package main

import (
	"errors"
	"net/http"
	"net/url"
	"os"
	"strings"
)

type mediaAPI struct {
	directory string
	storage   *objectStore
	origins   map[string]bool
}

func validOrigin(origin string) bool {
	u, err := url.Parse(origin)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" &&
		origin == u.Scheme+"://"+u.Host && !strings.Contains(u.Host, "*")
}

func configuredAPI() (mediaAPI, error) {
	api := mediaAPI{directory: mediaDirectory(), origins: make(map[string]bool)}
	for _, origin := range strings.Split(os.Getenv("MEDIA_CORS_ORIGINS"), ",") {
		origin = strings.TrimSpace(origin)
		if origin == "" {
			continue
		}
		if !validOrigin(origin) {
			return mediaAPI{}, errors.New("invalid MEDIA_CORS_ORIGINS")
		}
		api.origins[origin] = true
	}
	switch os.Getenv("MEDIA_STORAGE_MODE") {
	case "", "local":
		if err := os.MkdirAll(api.directory, 0750); err != nil {
			return mediaAPI{}, err
		}
	case "supabase":
		store, err := configuredStore()
		if err != nil {
			return mediaAPI{}, err
		}
		api.storage = store
	default:
		return mediaAPI{}, errors.New("invalid MEDIA_STORAGE_MODE")
	}
	return api, nil
}

func (api mediaAPI) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", healthHandler)
	mux.HandleFunc("/api/v1/media/upload", api.handleUpload)
	mux.HandleFunc("/api/v1/media/files/", api.handleFile)
	return mux
}

// With no allowlist the same-origin gateway remains responsible for CORS.
func (api mediaAPI) preflight(w http.ResponseWriter, r *http.Request, methods string) bool {
	if len(api.origins) == 0 {
		return false
	}
	w.Header().Add("Vary", "Origin")
	origin := r.Header.Get("Origin")
	if api.origins[origin] {
		w.Header().Set("Access-Control-Allow-Origin", origin)
	}
	if r.Method != http.MethodOptions {
		return false
	}
	if !api.origins[origin] {
		http.Error(w, "Origin not allowed", http.StatusForbidden)
		return true
	}
	w.Header().Set("Access-Control-Allow-Methods", methods)
	w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
	w.Header().Set("Access-Control-Max-Age", "600")
	w.WriteHeader(http.StatusNoContent)
	return true
}
