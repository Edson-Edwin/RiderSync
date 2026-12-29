package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const maxImageBytes = 5 << 20
const maxUploadBytes = maxImageBytes + (1 << 20)

var imageTypes = map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
var mediaName = regexp.MustCompile(`^[a-f0-9]{32}\.(jpg|png|webp)$`)

func mediaDirectory() string {
	if dir := os.Getenv("MEDIA_DIR"); dir != "" {
		return dir
	}
	return "./uploads"
}

func main() {
	if len(os.Getenv("JWT_SECRET")) < 32 {
		log.Fatal("JWT_SECRET must be at least 32 characters")
	}
	api, err := configuredAPI()
	if err != nil {
		log.Fatal(err)
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8088"
	}
	addr := ":" + port
	if host := os.Getenv("BIND_ADDRESS"); host != "" {
		addr = net.JoinHostPort(host, port)
	}
	srv := &http.Server{Addr: addr, Handler: api.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 120 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func (api mediaAPI) handleUpload(w http.ResponseWriter, r *http.Request) {
	if api.preflight(w, r, "POST") {
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	origin := r.Header.Get("Origin")
	denied := len(api.origins) > 0 && origin != "" && !api.origins[origin]
	if denied || bearerUserID(r.Header.Get("Authorization"), os.Getenv("JWT_SECRET")) == "" {
		// nginx may still be streaming the multipart body when auth is rejected.
		// Drain within the same request-size limit before replying so net/http
		// does not close an unread large body and turn this 401 into a proxy 502.
		// io.Discard keeps memory bounded; the server ReadTimeout bounds slow reads.
		if _, err := io.Copy(io.Discard, r.Body); err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				http.Error(w, "Image upload is too large", http.StatusRequestEntityTooLarge)
			} else {
				http.Error(w, "Could not read image upload", http.StatusBadRequest)
			}
			return
		}
		if denied {
			http.Error(w, "Origin not allowed", http.StatusForbidden)
			return
		}
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	if err := r.ParseMultipartForm(128 << 10); err != nil {
		http.Error(w, "Invalid or oversized image upload", http.StatusBadRequest)
		return
	}
	defer r.MultipartForm.RemoveAll()
	source, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "file is required", http.StatusBadRequest)
		return
	}
	defer source.Close()
	if header.Size > maxImageBytes {
		http.Error(w, "Image must be at most 5 MiB", http.StatusRequestEntityTooLarge)
		return
	}
	prefix := make([]byte, 512)
	n, err := source.Read(prefix)
	if err != nil && err != io.EOF {
		http.Error(w, "Invalid image", http.StatusBadRequest)
		return
	}
	mime := http.DetectContentType(prefix[:n])
	extension := imageTypes[mime]
	if extension == "" {
		http.Error(w, "Only JPEG, PNG and WebP images are accepted", http.StatusUnsupportedMediaType)
		return
	}
	if _, err = source.Seek(0, io.SeekStart); err != nil {
		http.Error(w, "Invalid image", http.StatusBadRequest)
		return
	}
	random := make([]byte, 16)
	if _, err = rand.Read(random); err != nil {
		http.Error(w, "Upload unavailable", http.StatusInternalServerError)
		return
	}
	name := hex.EncodeToString(random) + "." + extension
	if api.storage != nil {
		if !api.storage.upload(r.Context(), name, mime, source, header.Size) {
			http.Error(w, "Image storage unavailable", http.StatusBadGateway)
			return
		}
	} else if !api.storeLocal(w, source, name) {
		return
	}
	url := "/api/v1/media/files/" + name
	if base := strings.TrimRight(os.Getenv("MEDIA_PUBLIC_BASE_URL"), "/"); base != "" {
		url = base + url
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]string{"status": "uploaded", "url": url})
}

func (api mediaAPI) storeLocal(w http.ResponseWriter, source io.Reader, name string) bool {
	if err := os.MkdirAll(api.directory, 0750); err != nil {
		http.Error(w, "Upload unavailable", http.StatusInternalServerError)
		return false
	}
	path := filepath.Join(api.directory, name)
	target, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0640)
	if err != nil {
		http.Error(w, "Upload unavailable", http.StatusInternalServerError)
		return false
	}
	written, copyErr := io.Copy(target, io.LimitReader(source, maxImageBytes+1))
	closeErr := target.Close()
	if copyErr != nil || closeErr != nil || written > maxImageBytes {
		_ = os.Remove(path)
		http.Error(w, "Could not store image", http.StatusBadRequest)
		return false
	}
	return true
}

func (api mediaAPI) handleFile(w http.ResponseWriter, r *http.Request) {
	if api.preflight(w, r, "GET, HEAD") {
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/api/v1/media/files/")
	if !mediaName.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	path := filepath.Join(api.directory, name)
	file, err := os.Open(path)
	if os.IsNotExist(err) && api.storage != nil {
		api.storage.serve(w, r, name)
		return
	}
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	imageHeaders(w)
	http.ServeContent(w, r, name, info.ModTime(), file)
}

func imageHeaders(w http.ResponseWriter) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "media-service"})
}
