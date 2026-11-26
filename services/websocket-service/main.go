package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/ridersync/platform"
	"github.com/ridersync/platform/identity"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

type Config struct {
	Port            string
	JWTSecret       string
	RideServiceURL  string
	AllowedOrigins  string
	RedisAddr       string
	ReadTimeout     time.Duration
	WriteTimeout    time.Duration
	IdleTimeout     time.Duration
	BroadcastWindow time.Duration
}

func getConfig() Config {
	return Config{
		Port:            strings.TrimSpace(getEnv("PORT", "8084")),
		JWTSecret:       strings.TrimSpace(getEnv("JWT_SECRET", "")),
		RideServiceURL:  strings.TrimRight(strings.TrimSpace(getEnv("RIDE_SERVICE_URL", "")), "/"),
		AllowedOrigins:  strings.TrimSpace(getEnv("ALLOWED_ORIGINS", "*")),
		RedisAddr:       strings.TrimSpace(getEnv("REDIS_URL", getEnv("REDIS_ADDR", ""))),
		ReadTimeout:     10 * time.Second,
		WriteTimeout:    0, // SSE writes receive a per-write deadline in the handler.
		IdleTimeout:     120 * time.Second,
		BroadcastWindow: 2 * time.Minute,
	}
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func main() {
	if err := platform.ValidateWeb(); err != nil {
		log.Fatal(err)
	}
	cfg := getConfig()
	if platform.Hosted() && cfg.RedisAddr == "" {
		log.Fatal("REDIS_URL required")
	}
	if err := identity.CheckConfig(cfg.JWTSecret); err != nil {
		log.Fatal(err)
	}
	if hub.redisClient == nil && cfg.RedisAddr != "" {
		hub.Close()
		hub = newHub(cfg.RedisAddr)
	}
	rootCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	publisherCtx, cancelPublisher := context.WithCancel(context.Background())
	publisherDone := make(chan struct{})
	go func() { defer close(publisherDone); telemetry.Run(publisherCtx) }()
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"status": "UP", "service": "websocket-service", "telemetry": telemetry.Status()})
	})
	mux.HandleFunc("/health/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if hub.redisClient == nil || hub.redisClient.Ping(ctx).Err() != nil {
			http.Error(w, "Redis unavailable", 503)
			return
		}
		w.Write([]byte(`{"status":"UP"}`))
	})
	mux.HandleFunc("/api/v1/ws/broadcast", handleBroadcastIngest)
	mux.HandleFunc("/api/v1/ws/ingest", handleWebSocketIngest)
	mux.HandleFunc("/api/v1/ws/locations", handleLiveLocations)
	mux.HandleFunc("/api/v1/ws/clock", handleClock)
	mux.HandleFunc("/ws/tracking", handleSSETrackingStream)
	server := &http.Server{Addr: net.JoinHostPort(os.Getenv("BIND_ADDRESS"), cfg.Port), Handler: platform.CORS(mux), ReadHeaderTimeout: cfg.ReadTimeout, ReadTimeout: cfg.ReadTimeout, WriteTimeout: cfg.WriteTimeout, IdleTimeout: cfg.IdleTimeout, BaseContext: func(net.Listener) context.Context { return rootCtx }}
	stopped := make(chan error, 1)
	go func() { stopped <- server.ListenAndServe() }()
	log.Printf("Starting live tracking service on port %s", cfg.Port)
	select {
	case <-rootCtx.Done():
	case err := <-stopped:
		if !errors.Is(err, http.ErrServerClosed) {
			log.Printf("Server error: %v", err)
		}
		stop()
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	_ = server.Shutdown(shutdownCtx)
	cancelPublisher()
	<-publisherDone
	if err := telemetry.Flush(shutdownCtx); err != nil {
		log.Printf("[WARN] Shutdown leaves %d telemetry updates undelivered: %v", telemetry.Status().Pending, err)
	}
	if telemetry.writer != nil {
		_ = telemetry.writer.Close()
	}
	hub.Close()
}
