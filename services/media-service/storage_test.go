package main

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	testOrigin     = "https://app.example"
	testStorageKey = "sb_secret_fixture"
	uploadPath     = "/api/v1/media/upload"
	filePath       = "/api/v1/media/files/"
)

func testReplica(t *testing.T, server *httptest.Server) mediaAPI {
	t.Helper()
	t.Setenv("MEDIA_DIR", t.TempDir())
	t.Setenv("JWT_SECRET", testAuthSecret)
	t.Setenv("MEDIA_STORAGE_MODE", "supabase")
	t.Setenv("MEDIA_SUPABASE_URL", server.URL)
	t.Setenv("MEDIA_SUPABASE_BUCKET", "images")
	t.Setenv("MEDIA_SUPABASE_SERVICE_KEY", testStorageKey)
	t.Setenv("MEDIA_PUBLIC_BASE_URL", "https://media.example/")
	t.Setenv("MEDIA_CORS_ORIGINS", testOrigin+", https://other.example")
	api, err := configuredAPI()
	if err != nil {
		t.Fatal(err)
	}
	api.storage.client.Transport = server.Client().Transport
	return api
}

func postImage(t *testing.T, api mediaAPI, origin string, data []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	file, err := form.CreateFormFile("file", "unused.jpg")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = file.Write(data); err != nil {
		t.Fatal(err)
	}
	if err = form.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, uploadPath, &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Origin", origin)
	req.Header.Set("Authorization", "Bearer "+validAuthToken(t, "rider", time.Now().Add(time.Hour)))
	w := httptest.NewRecorder()
	api.routes().ServeHTTP(w, req)
	return w
}

func TestSharedImageAcrossReplicas(t *testing.T) {
	var mu sync.Mutex
	var object []byte
	var name string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method == http.MethodPost {
			name = strings.TrimPrefix(r.URL.Path, "/storage/v1/object/images/")
			if !mediaName.MatchString(name) || !strings.HasSuffix(name, ".png") || r.Header.Get("Content-Type") != "image/png" ||
				r.Header.Get("apikey") != testStorageKey || r.Header.Get("Authorization") != "" || r.Header.Get("x-upsert") != "" {
				t.Error("wrong object write contract")
			}
			var err error
			object, err = io.ReadAll(r.Body)
			if err != nil || int64(len(object)) != r.ContentLength {
				t.Error("incomplete object write")
			}
			w.WriteHeader(http.StatusCreated)
			return
		}
		if r.URL.Path != "/storage/v1/object/public/images/"+name || r.Header.Get("apikey") != "" || r.Header.Get("Authorization") != "" {
			t.Error("wrong anonymous public read")
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Length", strconv.Itoa(len(object)))
		if r.Method == http.MethodGet {
			w.Write(object)
		}
	}))
	defer server.Close()
	first, second := testReplica(t, server), testReplica(t, server)
	data := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte("a"), 256<<10)...)
	w := postImage(t, first, testOrigin, data)
	var result struct{ URL string }
	if w.Code != 201 || w.Header().Get("Access-Control-Allow-Origin") != testOrigin || json.Unmarshal(w.Body.Bytes(), &result) != nil ||
		!strings.HasPrefix(result.URL, "https://media.example"+filePath) {
		t.Fatalf("upload failed %d", w.Code)
	}
	if files, err := os.ReadDir(first.directory); err != nil || len(files) > 0 {
		t.Fatal("shared upload retained a local copy")
	}
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		read := httptest.NewRecorder()
		req := httptest.NewRequest(method, result.URL, nil)
		req.Header.Set("Authorization", "Bearer unused")
		second.routes().ServeHTTP(read, req)
		if read.Code != 200 || read.Header().Get("Content-Type") != "image/png" || !strings.Contains(read.Header().Get("Cache-Control"), "immutable") ||
			read.Header().Get("Content-Length") != strconv.Itoa(len(data)) || (method == http.MethodGet && !bytes.Equal(read.Body.Bytes(), data)) ||
			(method == http.MethodHead && read.Body.Len() != 0) {
			t.Errorf("%s failed %d", method, read.Code)
		}
	}
	legacy := strings.Repeat("a", 32) + ".png"
	if err := os.WriteFile(filepath.Join(second.directory, legacy), data, 0600); err != nil {
		t.Fatal(err)
	}
	read := httptest.NewRecorder()
	second.routes().ServeHTTP(read, httptest.NewRequest("GET", filePath+legacy, nil))
	if read.Code != 200 || !bytes.Equal(data, read.Body.Bytes()) {
		t.Error("legacy file unavailable")
	}
}

func TestSharedStoreErrorsAndCORS(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			t.Error("storage redirect followed")
		}
		if r.Method == "POST" {
			w.Header().Set("Location", "/redirect")
			http.Error(w, testStorageKey, 307)
			return
		}
		switch filepath.Base(r.URL.Path)[0] {
		case 'a':
			http.Error(w, testStorageKey, 404)
		case 'b':
			http.Error(w, testStorageKey, 503)
		case 'c':
			w.Header().Set("Content-Type", "image/png")
			w.Write([]byte("<html>"))
		case 'd':
			w.Header().Set("Content-Type", "image/png")
			w.(http.Flusher).Flush()
			w.Write([]byte("\x89PNG\r\n\x1a\n"))
		case 'e':
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Length", strconv.Itoa(maxImageBytes+1))
		default:
			t.Error("invalid name reached storage")
		}
	}))
	defer server.Close()
	api := testReplica(t, server)
	for origin, status := range map[string]int{testOrigin: 204, "https://other.example": 204, testOrigin + ".invalid": 403} {
		req := httptest.NewRequest("OPTIONS", uploadPath, nil)
		req.Header.Set("Origin", origin)
		req.Header.Set("Access-Control-Request-Method", "POST")
		w := httptest.NewRecorder()
		api.routes().ServeHTTP(w, req)
		if w.Code != status || (status == 204 && (w.Header().Get("Access-Control-Allow-Origin") != origin ||
			!strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "Authorization"))) ||
			(status == 403 && w.Header().Get("Access-Control-Allow-Origin") != "") {
			t.Error("unexpected preflight", origin, w.Code)
		}
	}
	data := []byte("\x89PNG\r\n\x1a\n")
	if w := postImage(t, api, "https://wrong.example", data); w.Code != 403 {
		t.Error("unlisted origin allowed")
	}
	if w := postImage(t, api, "", data); w.Code != 502 || strings.Contains(w.Body.String(), testStorageKey) {
		t.Error("storage failure mishandled")
	}
	if files, _ := os.ReadDir(api.directory); len(files) > 0 {
		t.Error("failed hosted upload fell back to local disk")
	}
	for prefix, status := range map[string]int{"a": 404, "b": 502, "c": 502, "d": 200, "e": 502, "x": 404} {
		w := httptest.NewRecorder()
		api.routes().ServeHTTP(w, httptest.NewRequest("GET", filePath+strings.Repeat(prefix, 32)+".png", nil))
		if w.Code != status || strings.Contains(w.Body.String(), testStorageKey) || (status != 200 && w.Header().Get("Cache-Control") != "") {
			t.Error(prefix, "unexpected object response", w.Code)
		}
	}
}

func TestStorageConfigValidation(t *testing.T) {
	server := httptest.NewTLSServer(http.NotFoundHandler())
	defer server.Close()
	testReplica(t, server)
	for key, bad := range map[string]string{
		"MEDIA_STORAGE_MODE": "unknown", "MEDIA_CORS_ORIGINS": "*", "MEDIA_SUPABASE_URL": "http://storage.example",
		"MEDIA_SUPABASE_BUCKET": "../private", "MEDIA_SUPABASE_SERVICE_KEY": "",
	} {
		t.Run(key, func(t *testing.T) {
			t.Setenv(key, bad)
			if _, err := configuredAPI(); err == nil || strings.Contains(err.Error(), testStorageKey) {
				t.Error("expected sanitized configuration failure")
			}
		})
	}
}
