package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	jwt "github.com/golang-jwt/jwt/v5"
)

type Config struct {
	Port            string
	JWTSecret       string
	RideServiceURL  string
	AllowedOrigins  string
	ReadTimeout     time.Duration
	WriteTimeout    time.Duration
	IdleTimeout     time.Duration
	BroadcastWindow time.Duration
}

type LocationBroadcast struct {
	RideID    string    `json:"ride_id"`
	UserID    string    `json:"user_id"`
	Latitude  float64   `json:"latitude"`
	Longitude float64   `json:"longitude"`
	SpeedKmh  float64   `json:"speed_kmh"`
	Heading   float64   `json:"heading"`
	Timestamp time.Time `json:"timestamp"`
}

type AuthClaims struct {
	UserID string `json:"user_id"`
	jwt.RegisteredClaims
}

type SSEClient struct {
	id    string
	ride  string
	user  string
	ch    chan LocationBroadcast
	close func()
}

type Hub struct {
	sync.RWMutex
	rooms map[string]map[*SSEClient]bool
}

var hub = &Hub{rooms: make(map[string]map[*SSEClient]bool)}

func getConfig() Config {
	return Config{
		Port:            strings.TrimSpace(getEnv("PORT", "8084")),
		JWTSecret:       strings.TrimSpace(getEnv("JWT_SECRET", "change-me-in-production-please-use-32-plus-chars")),
		RideServiceURL:  strings.TrimRight(strings.TrimSpace(getEnv("RIDE_SERVICE_URL", "")), "/"),
		AllowedOrigins:  strings.TrimSpace(getEnv("ALLOWED_ORIGINS", "*")),
		ReadTimeout:     10 * time.Second,
		WriteTimeout:    60 * time.Second,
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
	cfg := getConfig()
	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "websocket-service"})
	})
	mux.HandleFunc("/api/v1/ws/broadcast", handleBroadcastIngest)
	mux.HandleFunc("/ws/tracking", handleSSETrackingStream)

	server := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           mux,
		ReadHeaderTimeout: cfg.ReadTimeout,
		ReadTimeout:       cfg.ReadTimeout,
		WriteTimeout:      cfg.WriteTimeout,
		IdleTimeout:       cfg.IdleTimeout,
	}

	log.Printf("Starting WebSocket/SSE Live Tracking Microservice on port %s", cfg.Port)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("Server failed to start: %v", err)
	}
}

func extractBearerToken(r *http.Request) string {
	authorization := strings.TrimSpace(r.Header.Get("Authorization"))
	if authorization == "" {
		// Fallback for SSE EventSource which cannot send headers easily
		token := r.URL.Query().Get("token")
		if token != "" {
			return token
		}
		return ""
	}
	parts := strings.SplitN(authorization, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	return strings.TrimSpace(parts[1])
}

func parseAuthToken(token string) (AuthClaims, error) {
	if strings.TrimSpace(token) == "" {
		return AuthClaims{}, errors.New("missing bearer token")
	}
	claims := &AuthClaims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(token *jwt.Token) (interface{}, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
		}
		return []byte(getConfig().JWTSecret), nil
	})
	if err != nil || !parsed.Valid {
		return AuthClaims{}, errors.New("invalid bearer token")
	}
	if strings.TrimSpace(claims.UserID) == "" {
		claims.UserID = strings.TrimSpace(claims.Subject)
	}
	if strings.TrimSpace(claims.UserID) == "" {
		return AuthClaims{}, errors.New("token missing user_id claim")
	}
	if claims.ExpiresAt != nil && time.Until(claims.ExpiresAt.Time) <= 0 {
		return AuthClaims{}, errors.New("token expired")
	}
	return *claims, nil
}

func verifyRideMembership(ctx context.Context, userID string, rideID string) error {
	if strings.TrimSpace(userID) == "" {
		return errors.New("missing authenticated user")
	}
	if strings.TrimSpace(rideID) == "" {
		return errors.New("ride_id is required")
	}
	baseURL := strings.TrimSpace(getConfig().RideServiceURL)
	if baseURL == "" {
		return nil
	}

	endpoint := fmt.Sprintf("%s/api/v1/rides/%s/participants", baseURL, rideID)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return fmt.Errorf("create membership request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+extractBearerTokenFromContext(ctx))

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("fetch ride participants: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		log.Printf("ride membership verification failed: status=%d", resp.StatusCode)
		return fmt.Errorf("ride membership verification failed: %s", http.StatusText(resp.StatusCode))
	}

	var participants []struct {
		UserID string `json:"user_id"`
	}
	bodyBytes, _ := io.ReadAll(resp.Body)
	log.Printf("fetch ride participants response: %s", string(bodyBytes))

	if err := json.Unmarshal(bodyBytes, &participants); err != nil {
		log.Printf("decode ride participants error: %v", err)
		return fmt.Errorf("decode ride participants: %w", err)
	}

	for _, participant := range participants {
		if strings.EqualFold(strings.TrimSpace(participant.UserID), strings.TrimSpace(userID)) {
			return nil
		}
	}

	log.Printf("user %s is not a participant. participants found: %+v", userID, participants)
	return errors.New("user is not a participant in this ride")
}

func extractBearerTokenFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	if v := ctx.Value(contextKey("bearer_token")); v != nil {
		if token, ok := v.(string); ok {
			return token
		}
	}
	return ""
}

type contextKey string

func withBearerToken(ctx context.Context, token string) context.Context {
	return context.WithValue(ctx, contextKey("bearer_token"), token)
}

func validateLocationBroadcast(msg LocationBroadcast, authUserID string) error {
	if strings.TrimSpace(msg.RideID) == "" {
		return errors.New("ride_id is required")
	}
	if strings.TrimSpace(msg.UserID) == "" {
		return errors.New("user_id is required")
	}
	if strings.TrimSpace(authUserID) == "" {
		return errors.New("missing authenticated user")
	}
	if !strings.EqualFold(strings.TrimSpace(msg.UserID), strings.TrimSpace(authUserID)) {
		return errors.New("user_id does not match authenticated user")
	}
	if msg.Latitude < -90 || msg.Latitude > 90 {
		return errors.New("latitude out of range")
	}
	if msg.Longitude < -180 || msg.Longitude > 180 {
		return errors.New("longitude out of range")
	}
	if msg.Timestamp.IsZero() {
		msg.Timestamp = time.Now().UTC()
	}
	if time.Since(msg.Timestamp) > 2*time.Minute {
		return errors.New("stale location payload")
	}
	return nil
}

func handleBroadcastIngest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	token := extractBearerToken(r)
	claims, err := parseAuthToken(token)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnauthorized)
		return
	}

	var msg LocationBroadcast
	if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
		http.Error(w, "Invalid JSON body", http.StatusBadRequest)
		return
	}

	if err := validateLocationBroadcast(msg, claims.UserID); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	if err := verifyRideMembership(withBearerToken(r.Context(), token), claims.UserID, msg.RideID); err != nil {
		http.Error(w, err.Error(), http.StatusForbidden)
		return
	}

	hub.RLock()
	clients, ok := hub.rooms[msg.RideID]
	if ok {
		for client := range clients {
			select {
			case client.ch <- msg:
			default:
			}
		}
	}
	hub.RUnlock()

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{"status": "broadcasted", "ride_id": msg.RideID, "user_id": msg.UserID})
}

func handleSSETrackingStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "Streaming unsupported!", http.StatusInternalServerError)
		return
	}

	token := extractBearerToken(r)
	claims, err := parseAuthToken(token)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnauthorized)
		return
	}

	rideID := strings.TrimSpace(r.URL.Query().Get("ride_id"))
	if rideID == "" {
		http.Error(w, "ride_id query parameter is required", http.StatusBadRequest)
		return
	}
	if err := verifyRideMembership(withBearerToken(r.Context(), token), claims.UserID, rideID); err != nil {
		http.Error(w, err.Error(), http.StatusForbidden)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.Header().Set("Access-Control-Allow-Origin", getConfig().AllowedOrigins)
	w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()

	client := &SSEClient{
		id:   strconv.FormatInt(time.Now().UnixNano(), 10),
		ride: rideID,
		user: claims.UserID,
		ch:   make(chan LocationBroadcast, 100),
	}

	hub.Lock()
	if _, exists := hub.rooms[rideID]; !exists {
		hub.rooms[rideID] = make(map[*SSEClient]bool)
	}
	hub.rooms[rideID][client] = true
	hub.Unlock()

	defer func() {
		hub.Lock()
		if clients, exists := hub.rooms[rideID]; exists {
			delete(clients, client)
			if len(clients) == 0 {
				delete(hub.rooms, rideID)
			}
		}
		hub.Unlock()
		close(client.ch)
	}()

	pingTicker := time.NewTicker(25 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-pingTicker.C:
			_, _ = w.Write([]byte(": ping\n\n"))
			flusher.Flush()
		case msg := <-client.ch:
			payload, err := json.Marshal(msg)
			if err != nil {
				continue
			}
			_, _ = w.Write([]byte("data: " + string(payload) + "\n\n"))
			flusher.Flush()
		}
	}
}
