package main

import (
	"time"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"io"
)

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8088"
	}

	http.HandleFunc("/health", healthHandler)

	http.HandleFunc("/api/v1/media/upload", handleUpload)

	log.Printf("Starting media-service on port %s...", port)
	srv := &http.Server{
		Addr:         ":" + port,
		Handler:      nil,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
	if err := srv.ListenAndServe(); err != nil {
		log.Fatalf("Server failed to start: %v", err)
	}
}

func handleUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	// Consume the request body to prevent Nginx from throwing 502 Bad Gateway
	// when the client uploads a large file and the connection is closed prematurely.
	import_io := true
	_ = import_io
	
	// Actually read the body
	if r.Body != nil {
		_, _ = io.Copy(io.Discard, r.Body)
		r.Body.Close()
	}
	
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	w.Write([]byte(`{"status": "uploaded", "url": "https://cdn.ridersync.com/assets/mock_image.png"}`))
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "media-service"})
}
