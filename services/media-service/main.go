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
	if err := os.MkdirAll(mediaDirectory(), 0750); err != nil {
		log.Fatal(err)
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8088"
	}
	http.HandleFunc("/health", healthHandler)
	http.HandleFunc("/api/v1/media/upload", handleUpload)
	http.HandleFunc("/api/v1/media/files/", handleFile)
	addr := ":" + port
	if host := os.Getenv("BIND_ADDRESS"); host != "" {
		addr = net.JoinHostPort(host, port)
	}
	srv := &http.Server{Addr: addr, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 120 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func handleUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	if bearerUserID(r.Header.Get("Authorization"), os.Getenv("JWT_SECRET")) == "" {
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
	extension := map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[mime]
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
	if err = os.MkdirAll(mediaDirectory(), 0750); err != nil {
		http.Error(w, "Upload unavailable", http.StatusInternalServerError)
		return
	}
	path := filepath.Join(mediaDirectory(), name)
	target, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0640)
	if err != nil {
		http.Error(w, "Upload unavailable", http.StatusInternalServerError)
		return
	}
	written, copyErr := io.Copy(target, io.LimitReader(source, maxImageBytes+1))
	closeErr := target.Close()
	if copyErr != nil || closeErr != nil || written > maxImageBytes {
		_ = os.Remove(path)
		http.Error(w, "Could not store image", http.StatusBadRequest)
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

func handleFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(r.URL.Path, "/api/v1/media/files/")
	if !mediaName.MatchString(name) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(w, r, filepath.Join(mediaDirectory(), name))
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "media-service"})
}
