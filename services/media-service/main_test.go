package main

import (
	"bytes"
	"encoding/json"
	"github.com/ridersync/platform/session/testsession"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestHealthHandler(t *testing.T) {
	req, err := http.NewRequest("GET", "/health", nil)
	if err != nil {
		t.Fatal(err)
	}

	rr := httptest.NewRecorder()
	handler := http.HandlerFunc(healthHandler)

	handler.ServeHTTP(rr, req)

	if status := rr.Code; status != http.StatusOK {
		t.Errorf("handler returned wrong status code: got %v want %v",
			status, http.StatusOK)
	}

	var response map[string]string
	err = json.Unmarshal(rr.Body.Bytes(), &response)
	if err != nil {
		t.Fatalf("could not parse response JSON: %v", err)
	}

	if response["status"] != "UP" {
		t.Errorf("handler returned wrong status: got %v want %v", response["status"], "UP")
	}
	if response["service"] != "media-service" {
		t.Errorf("handler returned wrong service: got %v want %v", response["service"], "media-service")
	}
}

func TestUploadAndRetrieveImage(t *testing.T) {
	setAuthorityStatus := testsession.Serve(t)
	t.Setenv("JWT_SECRET", testAuthSecret)
	dir := t.TempDir()
	t.Setenv("MEDIA_DIR", dir)
	imageData := new(bytes.Buffer)
	if err := png.Encode(imageData, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	upload := func(data []byte, token string) *httptest.ResponseRecorder {
		body := new(bytes.Buffer)
		form := multipart.NewWriter(body)
		file, err := form.CreateFormFile("file", "photo.png")
		if err != nil {
			t.Fatal(err)
		}
		file.Write(data)
		form.Close()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/media/upload", body)
		req.Header.Set("Content-Type", form.FormDataContentType())
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		handleUpload(w, req)
		return w
	}
	if w := upload(imageData.Bytes(), ""); w.Code != 401 {
		t.Fatalf("anonymous upload status %d", w.Code)
	}
	token := validAuthToken(t, "rider", time.Now().Add(time.Hour))
	for _, status := range []int{401, 503} {
		setAuthorityStatus(status)
		if denied := upload(imageData.Bytes(), token); denied.Code != status {
			t.Fatalf("authority %d returned %d", status, denied.Code)
		}
		entries, err := os.ReadDir(dir)
		if err != nil || len(entries) != 0 {
			t.Fatal("rejected upload persisted content")
		}
	}
	setAuthorityStatus(200)
	w := upload(imageData.Bytes(), token)
	if w.Code != 201 {
		t.Fatalf("upload status %d: %s", w.Code, w.Body.String())
	}
	var result map[string]string
	json.Unmarshal(w.Body.Bytes(), &result)
	req := httptest.NewRequest(http.MethodGet, result["url"], nil)
	fetched := httptest.NewRecorder()
	handleFile(fetched, req)
	stored, err := png.Decode(fetched.Body)
	if fetched.Code != 200 || err != nil || stored.Bounds() != image.Rect(0, 0, 2, 2) {
		t.Fatal("stored image did not round trip")
	}
	if w := upload([]byte(`<svg onload="alert(1)"></svg>`), token); w.Code != 415 {
		t.Fatalf("active content accepted: %d", w.Code)
	}
	if w := upload(bytes.Repeat([]byte("x"), maxImageBytes+1), token); w.Code != 413 {
		t.Fatalf("oversized image status %d", w.Code)
	}
	os.WriteFile(filepath.Join(dir, "private.txt"), []byte("secret"), 0600)
	fetched = httptest.NewRecorder()
	handleFile(fetched, httptest.NewRequest("GET", "/api/v1/media/files/../private.txt", nil))
	if fetched.Code != 404 {
		t.Fatal("path traversal was not blocked")
	}
}
