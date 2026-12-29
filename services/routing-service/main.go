package main

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/segmentio/kafka-go"
)

var (
	rdb         *redis.Client
	ctx         = context.Background()
	jwtSecret   string
	routeEvents chan RouteCalculatedEvent

	// Memory-leaking map removed: rate limiting now backed by Redis

	osrmBaseURL   = "https://router.project-osrm.org"
	photonBaseURL = "https://photon.komoot.io"

	// Metrics
	routeRequestsTotal int64
	routeSuccessTotal  int64
	routeFailoverTotal int64
	routeLatencyMs     int64
	cacheHitsTotal     int64
	cacheMissesTotal   int64
	upstreamHealthy    bool = true
	upstreamHealthyMu  sync.RWMutex
)

type RouteCalculatedEvent struct {
	RouteID        string  `json:"route_id"`
	DistanceMeters float64 `json:"distance_meters"`
	Timestamp      string  `json:"timestamp"`
	UserId         string  `json:"user_id"`
	CacheHit       bool    `json:"cache_hit"`
	LatencyMs      int64   `json:"latency_ms"`
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8087"
	}

	jwtSecret = os.Getenv("JWT_SECRET")
	if jwtSecret == "" {
		log.Fatal("FATAL: JWT_SECRET environment variable must be set")
	}
	if len(jwtSecret) < 32 {
		log.Fatal("FATAL: JWT_SECRET must be at least 32 characters long")
	}

	// Initialize Redis with retry
	redisURL := os.Getenv("REDIS_URL")
	if redisURL == "" {
		redisURL = os.Getenv("REDIS_ADDR")
	}
	if redisURL == "" {
		redisURL = "redis:6379"
	}
	rdb = redis.NewClient(&redis.Options{
		Addr:                  redisURL,
		MaxRetries:            3,
		ContextTimeoutEnabled: true,
		PoolSize:              10,
		DialTimeout:           5 * time.Second,
		ReadTimeout:           3 * time.Second,
		WriteTimeout:          3 * time.Second,
	})

	if _, err := rdb.Ping(ctx).Result(); err != nil {
		log.Printf("[WARN] Redis connection failed, continuing with degraded cache: %v", err)
	}

	if writer, queue := newRouteEventPublisher(); writer != nil {
		routeEvents = queue
		go runRouteEventPublisher(writer, queue)
	}

	// Health check goroutine
	go monitorUpstreamHealth()

	// Metrics reporting goroutine
	go reportMetricsPeriodicly()

	http.HandleFunc("/health", handleHealth)
	http.HandleFunc("/api/v1/routing/calculate-route", withOptionalAuth(withLogging(handleCalculateRoute)))
	http.HandleFunc("/api/v1/geocoding/search", withOptionalAuth(withLogging(handleSearch)))
	http.HandleFunc("/api/v1/geocoding/reverse", withOptionalAuth(withLogging(handleReverse)))
	http.HandleFunc("/api/v1/metrics", withAuth(handleMetrics))

	log.Printf("[INFO] Starting routing-service on port %s", port)
	srv := &http.Server{
		Addr:         ":" + port,
		Handler:      nil,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
	if err := srv.ListenAndServe(); err != nil {
		log.Fatalf("[FATAL] Server failed to start: %v", err)
	}
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	upstreamHealthyMu.RLock()
	isHealthy := upstreamHealthy
	upstreamHealthyMu.RUnlock()

	status := "UP"
	statusCode := http.StatusOK
	if !isHealthy {
		status = "DEGRADED"
		statusCode = http.StatusServiceUnavailable
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"status":    status,
		"service":   "routing-service",
		"version":   "2.0",
		"timestamp": time.Now().Format(time.RFC3339),
	})
}

func handleMetrics(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"requests_total":     atomic.LoadInt64(&routeRequestsTotal),
		"success_total":      atomic.LoadInt64(&routeSuccessTotal),
		"failover_total":     atomic.LoadInt64(&routeFailoverTotal),
		"cache_hits_total":   atomic.LoadInt64(&cacheHitsTotal),
		"cache_misses_total": atomic.LoadInt64(&cacheMissesTotal),
		"avg_latency_ms":     atomic.LoadInt64(&routeLatencyMs),
	})
}

func monitorUpstreamHealth() {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()

	for range ticker.C {
		client := providerHTTPClient(3 * time.Second)
		resp, err := client.Get(fmt.Sprintf("%s/route/v1/driving/13.388860,52.517037;13.397634,52.529407?overview=false", osrmBaseURL))

		upstreamHealthyMu.Lock()
		if err != nil || resp.StatusCode != http.StatusOK {
			upstreamHealthy = false
			log.Printf("[WARN] Upstream OSRM unhealthy: %v", err)
		} else {
			upstreamHealthy = true
		}
		upstreamHealthyMu.Unlock()
		if resp != nil {
			resp.Body.Close()
		}
	}
}

func reportMetricsPeriodicly() {
	ticker := time.NewTicker(1 * time.Minute)
	defer ticker.Stop()

	for range ticker.C {
		log.Printf("[METRICS] Total=%d Success=%d Failover=%d CacheHit=%d CacheMiss=%d AvgLatency=%dms",
			atomic.LoadInt64(&routeRequestsTotal),
			atomic.LoadInt64(&routeSuccessTotal),
			atomic.LoadInt64(&routeFailoverTotal),
			atomic.LoadInt64(&cacheHitsTotal),
			atomic.LoadInt64(&cacheMissesTotal),
			atomic.LoadInt64(&routeLatencyMs),
		)
	}
}

func withLogging(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next(w, r)
		log.Printf("[%s] %s completed in %dms", r.Method, r.URL.Path, time.Since(start).Milliseconds())
	}
}

// Routing previews and geocoding are public. Supplied credentials must still
// validate; protected routes use withAuth and never treat an invalid JWT as a guest.
func withAuth(next http.HandlerFunc) http.HandlerFunc         { return withIdentity(next, false) }
func withOptionalAuth(next http.HandlerFunc) http.HandlerFunc { return withIdentity(next, true) }
func withIdentity(next http.HandlerFunc, public bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID := extractUserIDFromJWT(r)
		if userID == "" {
			if !public || r.Header.Get("Authorization") != "" {
				http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
				return
			}
			ip, _, err := net.SplitHostPort(r.RemoteAddr)
			if err != nil {
				ip = r.RemoteAddr
			}
			// Trust client IP headers only on explicitly configured gateway deployments.
			if os.Getenv("TRUST_PROXY_HEADERS") == "true" {
				if candidate := net.ParseIP(r.Header.Get("X-Real-IP")); candidate != nil {
					ip = candidate.String()
				}
			}
			userID = "guest-" + ip
		}
		if rdb != nil {
			rateKey := fmt.Sprintf("routing:rate:%s:%d", userID, time.Now().Unix()/60)
			pipe := rdb.TxPipeline()
			count := pipe.Incr(r.Context(), rateKey)
			pipe.Expire(r.Context(), rateKey, 2*time.Minute)
			if _, err := pipe.Exec(r.Context()); err != nil {
				http.Error(w, `{"error":"rate_limiter_unavailable"}`, http.StatusServiceUnavailable)
				return
			}
			if count.Val() > 100 {
				http.Error(w, `{"error":"rate_limit_exceeded"}`, http.StatusTooManyRequests)
				return
			}
		}
		r.Header.Set("X-User-Id", userID)
		next(w, r)
	}
}

func extractUserIDFromJWT(r *http.Request) string {
	return bearerUserID(r.Header.Get("Authorization"), jwtSecret)
}

type FrontendRouteRequest struct {
	Waypoints []struct {
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	} `json:"waypoints"`
	VehicleProfile string `json:"vehicle_profile"`
	Alternatives   int    `json:"alternatives"`
}

func (r *FrontendRouteRequest) Validate() error {
	if len(r.Waypoints) < 2 {
		return fmt.Errorf("at least 2 waypoints required, got %d", len(r.Waypoints))
	}
	if len(r.Waypoints) > 25 {
		return fmt.Errorf("maximum 25 waypoints allowed, got %d", len(r.Waypoints))
	}

	for i, wp := range r.Waypoints {
		if wp.Latitude < -90 || wp.Latitude > 90 {
			return fmt.Errorf("waypoint %d: invalid latitude %f", i, wp.Latitude)
		}
		if wp.Longitude < -180 || wp.Longitude > 180 {
			return fmt.Errorf("waypoint %d: invalid longitude %f", i, wp.Longitude)
		}
	}

	if r.VehicleProfile == "" {
		r.VehicleProfile = "car"
	}

	// Validate vehicle profile
	validProfiles := map[string]bool{"car": true, "motorcycle": true, "driving": true, "bike": true, "foot": true}
	if !validProfiles[r.VehicleProfile] {
		return fmt.Errorf("invalid vehicle profile: %s", r.VehicleProfile)
	}

	return nil
}

type OSRMResponse struct {
	Code   string `json:"code"`
	Routes []struct {
		Distance float64 `json:"distance"`
		Duration float64 `json:"duration"`
		Geometry struct {
			Type        string      `json:"type"`
			Coordinates [][]float64 `json:"coordinates"`
		} `json:"geometry"`
		Legs []struct {
			Steps []struct {
				Name     string  `json:"name"`
				Distance float64 `json:"distance"`
				Duration float64 `json:"duration"`
				Maneuver struct {
					Type     string    `json:"type"`
					Location []float64 `json:"location"`
					Modifier string    `json:"modifier"`
				} `json:"maneuver"`
			} `json:"steps"`
		} `json:"legs"`
	} `json:"routes"`
}

type FrontendRouteResponse struct {
	Approximate bool `json:"approximate"`
	Geometry    struct {
		Type        string      `json:"type"`
		Coordinates [][]float64 `json:"coordinates"`
	} `json:"geometry"`
	DistanceMeters  float64            `json:"distance_meters"`
	DurationSeconds float64            `json:"duration_seconds"`
	EtaFormatted    string             `json:"eta_formatted"`
	Instructions    []RouteInstruction `json:"instructions"`
}

type RouteInstruction struct {
	Text            string  `json:"text"`
	Interval        []int   `json:"interval,omitempty"`
	DistanceMeters  float64 `json:"distance_meters"`
	DurationSeconds float64 `json:"duration_seconds"`
}

// Haversine formula for straight-line fallback
func haversine(lat1, lon1, lat2, lon2 float64) float64 {
	const R = 6371e3 // Earth radius in meters
	phi1 := lat1 * math.Pi / 180
	phi2 := lat2 * math.Pi / 180
	deltaPhi := (lat2 - lat1) * math.Pi / 180
	deltaLambda := (lon2 - lon1) * math.Pi / 180

	a := math.Sin(deltaPhi/2)*math.Sin(deltaPhi/2) +
		math.Cos(phi1)*math.Cos(phi2)*
			math.Sin(deltaLambda/2)*math.Sin(deltaLambda/2)
	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))

	return R * c
}

func isValidCoordinate(latStr, lonStr string) bool {
	var lat, lon float64
	_, err := fmt.Sscanf(latStr, "%f", &lat)
	if err != nil || lat < -90 || lat > 90 {
		return false
	}
	_, err = fmt.Sscanf(lonStr, "%f", &lon)
	if err != nil || lon < -180 || lon > 180 {
		return false
	}
	return true
}

// Keep the original cache key bytes, including the trailing separator.
// The provider accepts the same ordered points without that separator.
func routeCacheInput(req FrontendRouteRequest) (string, []byte) {
	data := make([]byte, 0, len(req.VehicleProfile)+1+24*len(req.Waypoints))
	data = append(data, req.VehicleProfile...)
	data = append(data, ':')
	start := len(data)
	for _, wp := range req.Waypoints {
		data = strconv.AppendFloat(data, wp.Longitude, 'f', 6, 64)
		data = append(data, ',')
		data = strconv.AppendFloat(data, wp.Latitude, 'f', 6, 64)
		data = append(data, ';')
	}
	digest := md5.Sum(data)
	return hex.EncodeToString(digest[:]), data[start : len(data)-1]
}

func handleCalculateRoute(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	atomic.AddInt64(&routeRequestsTotal, 1)
	start := time.Now()

	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"method_not_allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	var req FrontendRouteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		log.Printf("[ERROR] Failed to parse route request: %v", err)
		http.Error(w, `{"error":"invalid_request_body"}`, http.StatusBadRequest)
		return
	}

	// Validate request
	if err := req.Validate(); err != nil {
		log.Print("[WARN] Invalid route request")
		http.Error(w, fmt.Sprintf(`{"error":"%s"}`, err.Error()), http.StatusBadRequest)
		return
	}

	userID := r.Header.Get("X-User-Id")
	routeHash, coordStr := routeCacheInput(req)

	// Check Redis Cache
	cachedRoute, err := rdb.Get(ctx, "route:"+routeHash).Result()
	if err == nil && cachedRoute != "" {
		atomic.AddInt64(&cacheHitsTotal, 1)
		atomic.StoreInt64(&routeLatencyMs, time.Since(start).Milliseconds())

		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Cache", "HIT")
		w.Write([]byte(cachedRoute))

		// Async telemetry
		publishRouteEvent(routeHash, userID, true, time.Since(start).Milliseconds())
		return
	}

	atomic.AddInt64(&cacheMissesTotal, 1)

	// Map profiles to OSRM supported profiles
	osrmProfile := req.VehicleProfile
	if osrmProfile == "car" || osrmProfile == "motorcycle" {
		osrmProfile = "driving"
	}

	// Calculate route via OSRM
	osrmURL := fmt.Sprintf("%s/route/v1/%s/%s?overview=full&geometries=geojson&steps=true",
		osrmBaseURL, osrmProfile, coordStr)

	client := providerHTTPClient(8 * time.Second)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, osrmURL, nil)
	if err != nil {
		http.Error(w, "Invalid routing endpoint", 500)
		return
	}
	resp, err := client.Do(request)
	if resp != nil {
		defer resp.Body.Close()
	}

	var frontendResp FrontendRouteResponse
	var isFallback bool = false

	if err != nil || resp == nil || resp.StatusCode != http.StatusOK {
		atomic.AddInt64(&routeFailoverTotal, 1)
		isFallback = true
		log.Print("[FALLBACK] OSRM request failed, using distance estimate")

		dist := 0.0
		var coords [][]float64
		for i := 0; i < len(req.Waypoints)-1; i++ {
			p1 := req.Waypoints[i]
			p2 := req.Waypoints[i+1]
			dist += haversine(p1.Latitude, p1.Longitude, p2.Latitude, p2.Longitude)
			coords = append(coords, []float64{p1.Longitude, p1.Latitude})
		}
		coords = append(coords, []float64{req.Waypoints[len(req.Waypoints)-1].Longitude, req.Waypoints[len(req.Waypoints)-1].Latitude})

		frontendResp = FrontendRouteResponse{
			DistanceMeters: dist,
			EtaFormatted:   "Estimated (Haversine fallback)",
		}
		frontendResp.Geometry.Type = "LineString"
		frontendResp.Geometry.Coordinates = coords
		frontendResp.Instructions = []RouteInstruction{
			{Text: "Start"},
			{Text: "Continue to destination"},
			{Text: "Arrive at destination"},
		}
	} else {
		atomic.AddInt64(&routeSuccessTotal, 1)
		defer resp.Body.Close()

		var osrmResp OSRMResponse
		if err := json.NewDecoder(resp.Body).Decode(&osrmResp); err != nil || osrmResp.Code != "Ok" || len(osrmResp.Routes) == 0 {
			atomic.AddInt64(&routeFailoverTotal, 1)
			isFallback = true
			log.Printf("[FALLBACK] Failed to parse OSRM response for route %s: %v", routeHash[:8], err)

			dist := 0.0
			var coords [][]float64
			for i := 0; i < len(req.Waypoints)-1; i++ {
				p1 := req.Waypoints[i]
				p2 := req.Waypoints[i+1]
				dist += haversine(p1.Latitude, p1.Longitude, p2.Latitude, p2.Longitude)
				coords = append(coords, []float64{p1.Longitude, p1.Latitude})
			}
			coords = append(coords, []float64{req.Waypoints[len(req.Waypoints)-1].Longitude, req.Waypoints[len(req.Waypoints)-1].Latitude})

			frontendResp = FrontendRouteResponse{
				DistanceMeters: dist,
				EtaFormatted:   "Estimated (Response parse error)",
			}
			frontendResp.Geometry.Type = "LineString"
			frontendResp.Geometry.Coordinates = coords
			frontendResp.Instructions = []RouteInstruction{
				{Text: "Start"},
				{Text: "Continue to destination"},
				{Text: "Arrive at destination"},
			}
		} else {
			route := osrmResp.Routes[0]

			mins := int64(route.Duration) / 60
			hours := mins / 60
			mins = mins % 60
			etaStr := fmt.Sprintf("%d mins", mins)
			if hours > 0 {
				etaStr = fmt.Sprintf("%d hrs %d mins", hours, mins)
			}

			frontendResp = FrontendRouteResponse{
				DistanceMeters:  route.Distance,
				DurationSeconds: route.Duration,
				EtaFormatted:    etaStr,
			}
			frontendResp.Geometry.Type = route.Geometry.Type
			frontendResp.Geometry.Coordinates = route.Geometry.Coordinates

			lastIndex := 0
			for _, leg := range route.Legs {
				for _, step := range leg.Steps {
					instruction := strings.TrimSpace(fmt.Sprintf("%s %s %s", step.Maneuver.Type, step.Maneuver.Modifier, step.Name))
					entry := RouteInstruction{Text: instruction, DistanceMeters: step.Distance, DurationSeconds: step.Duration}
					if len(step.Maneuver.Location) >= 2 {
						best := math.Inf(1)
						index := lastIndex
						for i := lastIndex; i < len(route.Geometry.Coordinates); i++ {
							coord := route.Geometry.Coordinates[i]
							if len(coord) < 2 {
								continue
							}
							d := haversine(coord[1], coord[0], step.Maneuver.Location[1], step.Maneuver.Location[0])
							if d < best {
								best = d
								index = i
							}
							if d < 0.1 {
								break
							}
						}
						if best < 30 {
							entry.Interval = []int{index, len(route.Geometry.Coordinates) - 1}
							lastIndex = index
							if n := len(frontendResp.Instructions); n > 0 && len(frontendResp.Instructions[n-1].Interval) == 2 {
								frontendResp.Instructions[n-1].Interval[1] = index
							}
						}
					}
					frontendResp.Instructions = append(frontendResp.Instructions, entry)
				}
			}
			if len(frontendResp.Instructions) == 0 {
				frontendResp.Instructions = append(frontendResp.Instructions, RouteInstruction{Text: "Continue along route"})
			}
		}
	}

	frontendResp.Approximate = isFallback
	respJSON, _ := json.Marshal(frontendResp)

	// Keep provider outages out of the long-lived route cache.
	ttl := 10 * 24 * time.Hour
	if isFallback {
		ttl = 30 * time.Second
	}
	rdb.Set(ctx, "route:"+routeHash, respJSON, ttl)

	// Async telemetry and metrics
	latencyMs := time.Since(start).Milliseconds()
	atomic.StoreInt64(&routeLatencyMs, latencyMs)
	publishRouteEvent(routeHash, userID, false, latencyMs)

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Cache", "MISS")
	w.Header().Set("X-Fallback", fmt.Sprintf("%v", isFallback))
	w.Write(respJSON)
}

// Disable only after confirming that downstream analytics no longer depend on the topic.
func newRouteEventPublisher() (*kafka.Writer, chan RouteCalculatedEvent) {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("ROUTE_EVENTS_ENABLED")), "false") {
		return nil, nil
	}
	kafkaURL := os.Getenv("KAFKA_URL")
	if kafkaURL == "" {
		kafkaURL = os.Getenv("KAFKA_BROKER")
	}
	if kafkaURL == "" {
		kafkaURL = "kafka:29092"
	}
	writer := &kafka.Writer{
		Addr:            kafka.TCP(kafkaURL),
		Topic:           "route_calculated_events",
		BatchTimeout:    100 * time.Millisecond,
		WriteTimeout:    2 * time.Second,
		Balancer:        &kafka.LeastBytes{},
		MaxAttempts:     3,
		WriteBackoffMin: 100 * time.Millisecond,
		WriteBackoffMax: 1 * time.Second,
	}
	return writer, make(chan RouteCalculatedEvent, 32)
}

func publishRouteEvent(routeHash, userID string, cacheHit bool, latencyMs int64) {
	if routeEvents == nil {
		return
	}
	event := RouteCalculatedEvent{RouteID: routeHash, Timestamp: time.Now().Format(time.RFC3339), UserId: userID, CacheHit: cacheHit, LatencyMs: latencyMs}
	select {
	case routeEvents <- event:
	default:
		log.Printf("route telemetry queue full; dropping analytics event")
	}
}

func runRouteEventPublisher(writer *kafka.Writer, queue <-chan RouteCalculatedEvent) {
	for event := range queue {
		payload, err := json.Marshal(event)
		if err != nil {
			continue
		}
		publishCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		err = writer.WriteMessages(publishCtx, kafka.Message{Key: []byte(event.RouteID), Value: payload})
		cancel()
		if err != nil {
			log.Printf("route telemetry publish failed: %v", err)
		}
	}
}

type PhotonResponse struct {
	Features []struct {
		Geometry struct {
			Coordinates []float64 `json:"coordinates"`
		} `json:"geometry"`
		Properties struct {
			Name     string `json:"name"`
			City     string `json:"city"`
			State    string `json:"state"`
			Country  string `json:"country"`
			Street   string `json:"street"`
			OsmValue string `json:"osm_value"`
		} `json:"properties"`
	} `json:"features"`
}

type SearchResult struct {
	Name      string  `json:"name"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	City      string  `json:"city,omitempty"`
	State     string  `json:"state,omitempty"`
	Country   string  `json:"country,omitempty"`
	Category  string  `json:"category,omitempty"`
}

type SearchResponse struct {
	Hits    []SearchResult `json:"hits"`
	Results []SearchResult `json:"results"`
}

func handleSearch(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if r.Method != http.MethodGet {
		http.Error(w, `{"error":"method_not_allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	query := r.URL.Query().Get("q")
	if query == "" {
		http.Error(w, `{"error":"missing_q_parameter"}`, http.StatusBadRequest)
		return
	}

	// Validate query length to prevent DoS
	if len(query) > 256 {
		http.Error(w, `{"error":"query_too_long"}`, http.StatusBadRequest)
		return
	}

	lat := r.URL.Query().Get("lat")
	lon := r.URL.Query().Get("lon")

	// Check cache first
	cacheKey := fmt.Sprintf("search:%s:%s:%s", query, lat, lon)
	if cached, err := rdb.Get(ctx, cacheKey).Result(); err == nil {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Cache", "HIT")
		w.Write([]byte(cached))
		return
	}

	photonURL := fmt.Sprintf("%s/api/?q=%s&limit=5", photonBaseURL, url.QueryEscape(query))
	if lat != "" && lon != "" {
		photonURL += fmt.Sprintf("&lat=%s&lon=%s", lat, lon)
	}

	client := providerHTTPClient(5 * time.Second)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, photonURL, nil)
	if err != nil {
		http.Error(w, "Invalid geocoding endpoint", 500)
		return
	}
	resp, err := client.Do(request)
	if err != nil {
		log.Print("[ERROR] Photon search request failed")
		http.Error(w, `{"error":"upstream_unavailable"}`, http.StatusServiceUnavailable)
		return
	}
	defer resp.Body.Close()

	var photonResp PhotonResponse
	if err := json.NewDecoder(resp.Body).Decode(&photonResp); err != nil {
		log.Printf("[ERROR] Failed to parse geocoding response: %v", err)
		http.Error(w, `{"error":"invalid_response"}`, http.StatusInternalServerError)
		return
	}

	var searchResp SearchResponse
	searchResp.Results = []SearchResult{}
	searchResp.Hits = []SearchResult{}

	for _, f := range photonResp.Features {
		if len(f.Geometry.Coordinates) < 2 {
			continue
		}

		nameParts := []string{}
		if f.Properties.Name != "" {
			nameParts = append(nameParts, f.Properties.Name)
		} else if f.Properties.Street != "" {
			nameParts = append(nameParts, f.Properties.Street)
		}

		if f.Properties.City != "" && f.Properties.City != f.Properties.Name {
			nameParts = append(nameParts, f.Properties.City)
		}
		if f.Properties.State != "" {
			nameParts = append(nameParts, f.Properties.State)
		}
		if f.Properties.Country != "" {
			nameParts = append(nameParts, f.Properties.Country)
		}

		fullName := ""
		if len(nameParts) > 0 {
			fullName = nameParts[0]
			for i := 1; i < len(nameParts); i++ {
				fullName += ", " + nameParts[i]
			}
		} else {
			fullName = "Unknown Location"
		}

		res := SearchResult{
			Name:      fullName,
			Longitude: f.Geometry.Coordinates[0],
			Latitude:  f.Geometry.Coordinates[1],
			Lat:       f.Geometry.Coordinates[1],
			Lon:       f.Geometry.Coordinates[0],
			City:      f.Properties.City,
			State:     f.Properties.State,
			Country:   f.Properties.Country,
			Category:  f.Properties.OsmValue,
		}

		searchResp.Results = append(searchResp.Results, res)
		searchResp.Hits = append(searchResp.Hits, res)
	}

	respJSON, _ := json.Marshal(searchResp)

	// Cache for 7 days
	rdb.Set(ctx, cacheKey, respJSON, 7*24*time.Hour)

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Cache", "MISS")
	w.Write(respJSON)
}

func handleReverse(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if r.Method != http.MethodGet {
		http.Error(w, `{"error":"method_not_allowed"}`, http.StatusMethodNotAllowed)
		return
	}

	lat := r.URL.Query().Get("lat")
	lon := r.URL.Query().Get("lon")
	if lat == "" || lon == "" {
		http.Error(w, `{"error":"missing_lat_lon"}`, http.StatusBadRequest)
		return
	}

	// Validate coordinates
	if !isValidCoordinate(lat, lon) {
		http.Error(w, `{"error":"invalid_coordinates"}`, http.StatusBadRequest)
		return
	}

	// Check cache first
	cacheKey := fmt.Sprintf("reverse:%s:%s", lat, lon)
	if cached, err := rdb.Get(ctx, cacheKey).Result(); err == nil {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Cache", "HIT")
		w.Write([]byte(cached))
		return
	}

	photonURL := fmt.Sprintf("%s/reverse?lat=%s&lon=%s", photonBaseURL, lat, lon)

	client := providerHTTPClient(5 * time.Second)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, photonURL, nil)
	if err != nil {
		http.Error(w, "Invalid geocoding endpoint", 500)
		return
	}
	resp, err := client.Do(request)
	if err != nil {
		log.Print("[ERROR] Photon reverse request failed")
		http.Error(w, `{"error":"upstream_unavailable"}`, http.StatusServiceUnavailable)
		return
	}
	defer resp.Body.Close()

	var photonResp PhotonResponse
	if err := json.NewDecoder(resp.Body).Decode(&photonResp); err != nil {
		log.Printf("[ERROR] Failed to parse reverse geocoding response: %v", err)
		http.Error(w, `{"error":"invalid_response"}`, http.StatusInternalServerError)
		return
	}

	var result SearchResult
	if len(photonResp.Features) > 0 {
		f := photonResp.Features[0]
		nameParts := []string{}
		if f.Properties.Name != "" {
			nameParts = append(nameParts, f.Properties.Name)
		} else if f.Properties.Street != "" {
			nameParts = append(nameParts, f.Properties.Street)
		}

		if f.Properties.City != "" && f.Properties.City != f.Properties.Name {
			nameParts = append(nameParts, f.Properties.City)
		}
		if f.Properties.State != "" {
			nameParts = append(nameParts, f.Properties.State)
		}
		if f.Properties.Country != "" {
			nameParts = append(nameParts, f.Properties.Country)
		}

		fullName := ""
		if len(nameParts) > 0 {
			fullName = nameParts[0]
			for i := 1; i < len(nameParts); i++ {
				fullName += ", " + nameParts[i]
			}
		} else {
			fullName = fmt.Sprintf("Location (%.4f, %.4f)", f.Geometry.Coordinates[1], f.Geometry.Coordinates[0])
		}

		result.Name = fullName
		if len(f.Geometry.Coordinates) >= 2 {
			result.Longitude = f.Geometry.Coordinates[0]
			result.Latitude = f.Geometry.Coordinates[1]
			result.Lon = f.Geometry.Coordinates[0]
			result.Lat = f.Geometry.Coordinates[1]
		}
		result.City = f.Properties.City
		result.State = f.Properties.State
		result.Country = f.Properties.Country
		result.Category = f.Properties.OsmValue
	} else {
		result.Name = "Unknown Location"
	}

	respJSON, _ := json.Marshal(result)

	// Cache for 7 days
	rdb.Set(ctx, cacheKey, respJSON, 7*24*time.Hour)

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Cache", "MISS")
	w.Write(respJSON)
}

// Provider redirects must never send a route or geocoding request over plaintext.
func providerHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout, CheckRedirect: func(next *http.Request, previous []*http.Request) error {
		if len(previous) >= 10 || (len(previous) > 0 && previous[0].URL.Scheme == "https" && next.URL.Scheme != "https") {
			return http.ErrUseLastResponse
		}
		return nil
	}}
}
