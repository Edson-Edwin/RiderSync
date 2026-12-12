package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/ridersync/platform/identity"
	"github.com/ridersync/platform/session"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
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
	if err := identity.CheckConfig(os.Getenv("JWT_SECRET")); err != nil {
		log.Fatal(err)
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
	authority := r.Header.Get("Authorization")
	status := session.Status(r.Context(), authority, bearerUserID(authority, os.Getenv("JWT_SECRET")))
	if status != http.StatusOK {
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
		http.Error(w, http.StatusText(status), status)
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
	if err = storePublicImage(r.Context(), source, name); err != nil {
		http.Error(w, "Could not process image", http.StatusUnprocessableEntity)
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

// A separate directory distinguishes sanitized objects from pre-upgrade uploads.
var imageWorkers = make(chan struct{}, 2)

func storePublicImage(ctx context.Context, source io.ReadSeeker, name string) error {
	select {
	case imageWorkers <- struct{}{}:
		defer func() { <-imageWorkers }()
	case <-ctx.Done():
		return ctx.Err()
	}
	dir := filepath.Join(mediaDirectory(), "public-v2")
	if err := os.MkdirAll(dir, 0750); err != nil {
		return err
	}
	target, err := os.CreateTemp(dir, ".image-*")
	if err != nil {
		return err
	}
	defer os.Remove(target.Name())
	defer target.Close()
	codec := strings.TrimPrefix(filepath.Ext(name), ".")
	if codec == "jpg" {
		codec = "jpeg"
	}
	// Force the sniffed decoder. Never pass user filenames to ImageMagick.
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	args := []string{
		"-limit", "thread", "1", "-limit", "width", "8192", "-limit", "height", "8192",
		"-limit", "list-length", "64", "-limit", "memory", "192MiB",
		"-limit", "map", "0", "-limit", "disk", "0", codec + ":-",
	}
	program, err := exec.LookPath("magick")
	if err != nil {
		program, err = exec.LookPath("convert")
		if err != nil {
			return err
		}
		if codec == "png" || codec == "webp" {
			orientation, err := fallbackOrientation(ctx, source)
			if err != nil {
				return err
			}
			if orientation != "" {
				args = append(args, "-orient", orientation)
			}
		}
	}
	args = append(args, "-auto-orient", "-strip", "-define", "png:exclude-chunks=all", codec+":-")
	cmd := exec.CommandContext(ctx, program, args...)
	cmd.Stdin = source
	stream, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err = cmd.Start(); err != nil {
		return err
	}
	written, copyErr := io.Copy(target, io.LimitReader(stream, maxImageBytes+1))
	if copyErr != nil || written > maxImageBytes {
		cancel()
	}
	waitErr := cmd.Wait()
	if copyErr != nil || waitErr != nil || written == 0 || written > maxImageBytes {
		return fmt.Errorf("image processing failed")
	}
	if err = target.Close(); err != nil {
		return err
	}
	return os.Rename(target.Name(), filepath.Join(dir, name))
}

// ImageMagick 6 can rotate these formats but does not read the PNG eXIf
// chunk or a raw TIFF EXIF profile in WebP into its orientation field.
func fallbackOrientation(ctx context.Context, source io.ReadSeeker) (string, error) {
	probe := exec.CommandContext(ctx, "exiftool", "-config", "", "-n", "-s3", "-IFD0:Orientation", "-")
	input := &io.LimitedReader{R: source, N: maxImageBytes + 1}
	probe.Stdin = input
	value, err := probe.Output()
	if err != nil {
		return "", err
	}
	if input.N == 0 {
		return "", errors.New("image exceeds size limit")
	}
	if _, err := source.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	tag := strings.TrimSpace(string(value))
	if tag == "" {
		return "", nil
	}
	names := [...]string{"TopLeft", "TopRight", "BottomRight", "BottomLeft", "LeftTop", "RightTop", "RightBottom", "LeftBottom"}
	if len(tag) != 1 || tag[0] < '1' || tag[0] > '8' {
		return "", errors.New("invalid image orientation")
	}
	return names[tag[0]-'1'], nil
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
	path := filepath.Join(mediaDirectory(), "public-v2", name)
	if _, err := os.Stat(path); os.IsNotExist(err) {
		original, err := os.Open(filepath.Join(mediaDirectory(), name))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer original.Close()
		if err = storePublicImage(r.Context(), original, name); err != nil {
			http.Error(w, "Could not process image", http.StatusUnprocessableEntity)
			return
		}
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(w, r, path)
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "media-service"})
}
