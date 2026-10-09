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
	"github.com/redis/go-redis/v9"
	"github.com/segmentio/kafka-go"
	"golang.org/x/sync/singleflight"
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
	rooms       map[string]map[*SSEClient]bool
	redisClient *redis.Client
	subs        map[string]*redis.PubSub
	cancels     map[string]context.CancelFunc
}

func newHub(redisAddr string) *Hub {
	h := &Hub{
		rooms:   make(map[string]map[*SSEClient]bool),
		subs:    make(map[string]*redis.PubSub),
		cancels: make(map[string]context.CancelFunc),
	}
	if strings.TrimSpace(redisAddr) != "" {
		rdb := redis.NewClient(&redis.Options{
			Addr:        redisAddr,
			DialTimeout: 2 * time.Second,
			// Cap the Redis connection pool. Default is 10 × NumCPU() = 180 on
			// this server. websocket-service only needs a handful of concurrent
			// Pub/Sub subscriptions — 4 connections covers all active ride rooms.
			PoolSize: 4,
		})
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := rdb.Ping(ctx).Err(); err != nil {
			log.Printf("[WARN] Redis ping failed at %s: %v. Operating in standalone local mode.", redisAddr, err)
			_ = rdb.Close()
		} else {
			log.Printf("[INFO] Connected to Redis Pub/Sub cluster at %s", redisAddr)
			h.redisClient = rdb
		}
	}
	return h
}

var hub = newHub(os.Getenv("REDIS_ADDR"))

func (h *Hub) Register(client *SSEClient) {
	h.Lock()
	defer h.Unlock()

	room, exists := h.rooms[client.ride]
	if !exists {
		room = make(map[*SSEClient]bool)
		h.rooms[client.ride] = room

		if h.redisClient != nil {
			channel := "ride:tracking:" + client.ride
			ctx, cancel := context.WithCancel(context.Background())
			pubsub := h.redisClient.Subscribe(ctx, channel)
			h.subs[client.ride] = pubsub
			h.cancels[client.ride] = cancel

			go h.listenRedis(ctx, client.ride, pubsub)
		}
	}
	room[client] = true
}

func (h *Hub) Unregister(client *SSEClient) {
	h.Lock()
	defer h.Unlock()

	if room, exists := h.rooms[client.ride]; exists {
		delete(room, client)
		if len(room) == 0 {
			delete(h.rooms, client.ride)

			if cancel, ok := h.cancels[client.ride]; ok {
				cancel()
				delete(h.cancels, client.ride)
			}
			if pubsub, ok := h.subs[client.ride]; ok {
				_ = pubsub.Close()
				delete(h.subs, client.ride)
			}
		}
	}
	close(client.ch)
}

func (h *Hub) Broadcast(ctx context.Context, msg LocationBroadcast) error {
	payload, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("marshal location broadcast: %w", err)
	}

	if h.redisClient != nil {
		channel := "ride:tracking:" + msg.RideID
		err := h.redisClient.Publish(ctx, channel, payload).Err()
		if err != nil {
			log.Printf("[WARN] Redis Publish failed for channel %s: %v, falling back to local dispatch", channel, err)
			h.DispatchLocal(msg.RideID, msg)
			return err
		}
		return nil
	}

	h.DispatchLocal(msg.RideID, msg)
	return nil
}

func (h *Hub) listenRedis(ctx context.Context, rideID string, pubsub *redis.PubSub) {
	ch := pubsub.Channel()
	for {
		select {
		case <-ctx.Done():
			return
		case redisMsg, ok := <-ch:
			if !ok {
				return
			}
			var msg LocationBroadcast
			if err := json.Unmarshal([]byte(redisMsg.Payload), &msg); err != nil {
				log.Printf("[WARN] Failed to decode Redis pubsub payload on ride %s: %v", rideID, err)
				continue
			}
			h.DispatchLocal(rideID, msg)
		}
	}
}

func (h *Hub) DispatchLocal(rideID string, msg LocationBroadcast) {
	h.RLock()
	clients, ok := h.rooms[rideID]
	if ok {
		for client := range clients {
			select {
			case client.ch <- msg:
			default:
			}
		}
	}
	h.RUnlock()
}

func getConfig() Config {
	return Config{
		Port:            strings.TrimSpace(getEnv("PORT", "8084")),
		JWTSecret:       strings.TrimSpace(getEnv("JWT_SECRET", "")),
		RideServiceURL:  strings.TrimRight(strings.TrimSpace(getEnv("RIDE_SERVICE_URL", "")), "/"),
		AllowedOrigins:  strings.TrimSpace(getEnv("ALLOWED_ORIGINS", "*")),
		RedisAddr:       strings.TrimSpace(getEnv("REDIS_ADDR", "")),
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
	if cfg.JWTSecret == "" {
		log.Fatal("FATAL: JWT_SECRET environment variable must be set")
	}
	if len(cfg.JWTSecret) < 32 {
		log.Fatal("FATAL: JWT_SECRET must be at least 32 characters long")
	}
	if hub.redisClient == nil && cfg.RedisAddr != "" {
		hub = newHub(cfg.RedisAddr)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "websocket-service"})
	})
	mux.HandleFunc("/api/v1/ws/broadcast", handleBroadcastIngest)
	mux.HandleFunc("/api/v1/ws/ingest", handleWebSocketIngest)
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

var (
	rideMembershipGroup singleflight.Group
	httpClient          = &http.Client{Timeout: 2 * time.Second}
)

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

	// 1. Check L1 Cache
	cacheKey := rideID + ":" + userID
	if isMember, ok := localMemberCache.Get(cacheKey); ok {
		if isMember {
			return nil
		}
		return errors.New("user is not a participant of this ride")
	}

	// 2. Check L2 Cache (Redis)
	if hub != nil && hub.redisClient != nil {
		pipe := hub.redisClient.Pipeline()
		cachedKey := "ride:" + rideID + ":participants:cached"
		membersKey := "ride:" + rideID + ":participants"
		
		existsCmd := pipe.Exists(ctx, cachedKey)
		isMemberCmd := pipe.SIsMember(ctx, membersKey, userID)
		_, err := pipe.Exec(ctx)
		
		// If cached key exists, then our set of participants is valid and loaded
		if err == nil && existsCmd.Val() > 0 {
			isMember := isMemberCmd.Val()
			localMemberCache.Set(cacheKey, isMember, 1*time.Minute)
			if isMember {
				return nil
			}
			return errors.New("user is not a participant of this ride")
		}
	}

	// 3. Singleflight & HTTP Call (Only 1 goroutine executes this per rideID)
	result, err, _ := rideMembershipGroup.Do(rideID, func() (interface{}, error) {
		endpoint := fmt.Sprintf("%s/api/v1/rides/%s/participants", baseURL, rideID)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return false, fmt.Errorf("create membership request: %w", err)
		}
		req.Header.Set("Authorization", "Bearer "+extractBearerTokenFromContext(ctx))

		resp, err := httpClient.Do(req)
		if err != nil {
			return false, fmt.Errorf("fetch ride participants: %w", err)
		}
		defer resp.Body.Close()

		if resp.StatusCode != http.StatusOK {
			log.Printf("ride membership verification failed: status=%d", resp.StatusCode)
			return false, fmt.Errorf("ride membership verification failed: %s", http.StatusText(resp.StatusCode))
		}

		var participants []struct {
			UserID    string `json:"user_id"`
			UserIDAlt string `json:"userId"`
		}
		bodyBytes, _ := io.ReadAll(resp.Body)
		
		if err := json.Unmarshal(bodyBytes, &participants); err != nil {
			log.Printf("decode ride participants error: %v", err)
			return false, fmt.Errorf("decode ride participants: %w", err)
		}

		var memberIDs []interface{}
		isMember := false
		for _, p := range participants {
			pID := strings.TrimSpace(p.UserID)
			if pID == "" {
				pID = strings.TrimSpace(p.UserIDAlt)
			}
			if pID != "" {
				memberIDs = append(memberIDs, pID)
				if strings.EqualFold(pID, strings.TrimSpace(userID)) {
					isMember = true
				}
			}
		}

		// Populate L2 Cache via background context (so we don't tie up request ctx)
		if hub != nil && hub.redisClient != nil {
			bgCtx := context.Background()
			pipe := hub.redisClient.Pipeline()
			membersKey := "ride:" + rideID + ":participants"
			if len(memberIDs) > 0 {
				pipe.SAdd(bgCtx, membersKey, memberIDs...)
			}
			pipe.Set(bgCtx, "ride:"+rideID+":participants:cached", "1", 5*time.Minute)
			pipe.Expire(bgCtx, membersKey, 5*time.Minute)
			_, pErr := pipe.Exec(bgCtx)
			if pErr != nil {
				log.Printf("redis pipeline exec error (populating L2 cache): %v", pErr)
			}
		}

		return isMember, nil
	})

	if err != nil {
		return err
	}

	isMember := result.(bool)
	// Update L1 Cache for the current user
	localMemberCache.Set(cacheKey, isMember, 1*time.Minute)

	if isMember {
		return nil
	}
	return errors.New("user is not a participant of this ride")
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

func validateLocationBroadcast(msg *LocationBroadcast, authUserID string) error {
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

	if err := validateLocationBroadcast(&msg, claims.UserID); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	if err := verifyRideMembership(withBearerToken(r.Context(), token), claims.UserID, msg.RideID); err != nil {
		http.Error(w, err.Error(), http.StatusForbidden)
		return
	}

	if err := hub.Broadcast(r.Context(), msg); err != nil {
		log.Printf("[WARN] Hub broadcast returned error: %v", err)
	}

	payload, _ := json.Marshal(msg)
	_ = kafkaWriter.WriteMessages(context.Background(),
		kafka.Message{
			Key:   []byte(msg.RideID),
			Value: payload,
		},
	)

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
		// Channel buffer of 20: GPS updates arrive at most every 2-3s per client.
		// 20 slots = 40-60s of backlog before a slow client is dropped.
		// Original 100-buffer was 5× oversized, wasting ~6KB per active SSE client.
		ch: make(chan LocationBroadcast, 20),
	}

	log.Printf("[INFO] Client %s connected to SSE for ride %s", claims.UserID, rideID)

	hub.Register(client)
	defer hub.Unregister(client)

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
