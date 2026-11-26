package main

import (
	"context"
	"crypto/md5"
	"encoding/json"
	"fmt"
	"github.com/ridersync/platform"
	"github.com/ridersync/platform/session"
	"io"
	"log"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/segmentio/kafka-go"
)

var (
	rdb         *redis.Client
	kafkaWriter *kafka.Writer
	ctx         = context.Background()
	jwtSecret   string
	routeEvents = make(chan RouteCalculatedEvent, 32)

	// Memory-leaking map removed: rate limiting now backed by Redis

	osrmBaseURL   = "https://router.project-osrm.org"
	photonBaseURL = "https://photon.komoot.io"

	// Metrics
	routeRequestsTotal  int64
	routeSuccessTotal   int64
	routeFailoverTotal  int64
	routeLatencyMs      int64
	cacheHitsTotal      int64
	cacheMissesTotal    int64
	routeLatencySamples int64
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

	var err error
	osrmBaseURL, err = providerOrigin("OSRM_BASE_URL", osrmBaseURL)
	if err != nil {
		log.Fatal(err)
	}
	photonBaseURL, err = providerOrigin("PHOTON_BASE_URL", photonBaseURL)
	if err != nil {
		log.Fatal(err)
	}
	options, err := platform.RedisOptions(platform.Env("REDIS_ADDR", "redis:6379"))
	if err != nil {
		log.Fatal(err)
	}
	rdb = redis.NewClient(options)

	if _, err := rdb.Ping(ctx).Result(); err != nil {
		log.Printf("[WARN] Redis connection failed, rate limiter unavailable")
	}

	// Initialize Kafka with retry
	kafkaURL := os.Getenv("KAFKA_URL")
	if kafkaURL == "" {
		kafkaURL = os.Getenv("KAFKA_BROKER")
	}
	if kafkaURL == "" {
		kafkaURL = "kafka:29092"
	}
	kafkaWriter = &kafka.Writer{
		Addr:            kafka.TCP(kafkaURL),
		Topic:           "route_calculated_events",
		BatchTimeout:    100 * time.Millisecond,
		WriteTimeout:    2 * time.Second,
		Balancer:        &kafka.LeastBytes{},
		MaxAttempts:     3,
		WriteBackoffMin: 100 * time.Millisecond,
		WriteBackoffMax: 1 * time.Second,
	}

	go runRouteEventPublisher()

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
	status := "UP"
	statusCode := http.StatusOK
	if rdb != nil {
		probe, cancel := context.WithTimeout(r.Context(), time.Second)
		defer cancel()
		if rdb.Ping(probe).Err() != nil {
			status = "DEGRADED"
			statusCode = http.StatusServiceUnavailable
		}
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
		"avg_latency_ms":     averageRouteLatency(),
	})
}

func providerOrigin(key, fallback string) (string, error) {
	raw := platform.Env(key, fallback)
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", fmt.Errorf("invalid %s", key)
	}
	ip := net.ParseIP(parsed.Hostname())
	local := parsed.Hostname() == "localhost" || (ip != nil && ip.IsLoopback())
	if parsed.Scheme != "https" && !(local && !platform.Hosted() && parsed.Scheme == "http") {
		return "", fmt.Errorf("%s requires HTTPS", key)
	}
	return strings.TrimRight(raw, "/"), nil
}

func recordRouteLatency(milliseconds int64) {
	atomic.AddInt64(&routeLatencyMs, milliseconds)
	atomic.AddInt64(&routeLatencySamples, 1)
}

func averageRouteLatency() int64 {
	samples := atomic.LoadInt64(&routeLatencySamples)
	if samples == 0 {
		return 0
	}
	return atomic.LoadInt64(&routeLatencyMs) / samples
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
			averageRouteLatency(),
		)
	}
}

func withLogging(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		userID := r.Header.Get("X-User-Id")
		log.Printf("[%s] %s %s from %s", r.Method, r.URL.Path, userID, r.RemoteAddr)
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
		if !public {
			if status := session.Status(r.Context(), r.Header.Get("Authorization"), userID); status != http.StatusOK {
				http.Error(w, http.StatusText(status), status)
				return
			}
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

type Waypoint struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

func (point *Waypoint) UnmarshalJSON(data []byte) error {
	var input struct {
		Latitude  *float64 `json:"latitude"`
		Longitude *float64 `json:"longitude"`
	}
	if err := json.Unmarshal(data, &input); err != nil || input.Latitude == nil || input.Longitude == nil {
		return fmt.Errorf("both waypoint coordinates are required")
	}
	point.Latitude, point.Longitude = *input.Latitude, *input.Longitude
	return nil
}

type FrontendRouteRequest struct {
	Waypoints      []Waypoint `json:"waypoints"`
	VehicleProfile string     `json:"vehicle_profile"`
	Alternatives   int        `json:"alternatives"`
}

func (r *FrontendRouteRequest) Validate() error {
	if len(r.Waypoints) < 2 {
		return fmt.Errorf("at least 2 waypoints required, got %d", len(r.Waypoints))
	}
	if len(r.Waypoints) > 26 {
		return fmt.Errorf("maximum 26 waypoints allowed, got %d", len(r.Waypoints))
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
	switch r.VehicleProfile {
	case "car", "driving", "motorcycle", "cruiser", "adventure", "scooter":
	case "bike", "foot":
		return fmt.Errorf("this road provider supports the driving profile only")
	default:
		return fmt.Errorf("unsupported vehicle profile")
	}

	return nil
}

type routeCoordinates [][]float64

func (coords *routeCoordinates) UnmarshalJSON(data []byte) error {
	var raw [][]*float64
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	out := make(routeCoordinates, 0, len(raw))
	for _, point := range raw {
		if len(point) < 2 || point[0] == nil || point[1] == nil || math.Abs(*point[0]) > 180 || math.Abs(*point[1]) > 90 {
			return fmt.Errorf("invalid route coordinates")
		}
		out = append(out, []float64{*point[0], *point[1]})
	}
	*coords = out
	return nil
}

type OSRMResponse struct {
	Code   string `json:"code"`
	Routes []struct {
		Distance *float64 `json:"distance"`
		Duration *float64 `json:"duration"`
		Geometry struct {
			Type        string           `json:"type"`
			Coordinates routeCoordinates `json:"coordinates"`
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

type RoutingDetails struct {
	RequestedProfile         string `json:"requested_profile"`
	Provider                 string `json:"provider"`
	EffectiveProfile         string `json:"effective_profile"`
	RouteKind                string `json:"route_kind"`
	MotorcycleAccessVerified bool   `json:"motorcycle_access_verified"`
}

type FrontendRouteResponse struct {
	Routing     RoutingDetails `json:"routing"`
	Approximate bool           `json:"approximate"`
	Geometry    struct {
		Type        string      `json:"type"`
		Coordinates [][]float64 `json:"coordinates"`
	} `json:"geometry"`
	DistanceMeters  float64            `json:"distance_meters"`
	DurationSeconds float64            `json:"duration_seconds,omitempty"`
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

func generateRouteHash(waypoints []Waypoint, profile string) string {
	coordStr := profile + ":"
	for _, wp := range waypoints {
		coordStr += fmt.Sprintf("%f,%f;", wp.Longitude, wp.Latitude)
	}
	return fmt.Sprintf("%x", md5.Sum([]byte(coordStr)))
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
		log.Printf("[WARN] Route request validation failed: %v", err)
		http.Error(w, fmt.Sprintf(`{"error":"%s"}`, err.Error()), http.StatusBadRequest)
		return
	}

	userID := r.Header.Get("X-User-Id")
	routeHash := generateRouteHash(req.Waypoints, req.VehicleProfile)

	// Check Redis Cache
	cachedRoute, err := rdb.Get(ctx, "route:v2:"+routeHash).Result()
	if err == nil && cachedRoute != "" {
		atomic.AddInt64(&cacheHitsTotal, 1)
		recordRouteLatency(time.Since(start).Milliseconds())
		log.Printf("[CACHE_HIT] route=%s user=%s latency=%dms", routeHash[:8], userID, time.Since(start).Milliseconds())

		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Cache", "HIT")
		w.Write([]byte(cachedRoute))

		// Async telemetry
		publishRouteEvent(routeHash, userID, true, time.Since(start).Milliseconds())
		return
	}

	atomic.AddInt64(&cacheMissesTotal, 1)

	frontendResp := fetchRoad(ctx, req)
	isFallback := frontendResp.Approximate
	if isFallback {
		atomic.AddInt64(&routeFailoverTotal, 1)
	} else {
		atomic.AddInt64(&routeSuccessTotal, 1)
	}
	respJSON, _ := json.Marshal(frontendResp)

	// Short-lived road data; an outage preview must yield promptly to a recovered provider.
	ttl := 2 * time.Minute
	if isFallback {
		ttl = 30 * time.Second
	}
	rdb.Set(ctx, "route:v2:"+routeHash, respJSON, ttl)

	// Async telemetry and metrics
	latencyMs := time.Since(start).Milliseconds()
	recordRouteLatency(latencyMs)
	publishRouteEvent(routeHash, userID, false, latencyMs)

	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Cache", "MISS")
	w.Header().Set("X-Fallback", fmt.Sprintf("%v", isFallback))
	w.Write(respJSON)
}

// The configured public OSRM dataset uses the driving profile for all motor vehicles.
func fetchRoad(ctx context.Context, req FrontendRouteRequest) FrontendRouteResponse {
	points := make([]string, 0, len(req.Waypoints))
	for _, p := range req.Waypoints {
		points = append(points, fmt.Sprintf("%f,%f", p.Longitude, p.Latitude))
	}
	address := fmt.Sprintf("%s/route/v1/driving/%s?overview=full&geometries=geojson&steps=true", osrmBaseURL, strings.Join(points, ";"))
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return straightLine(req)
	}
	client := providerHTTPClient(8 * time.Second)
	response, err := client.Do(request)
	if err != nil {
		return straightLine(req)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return straightLine(req)
	}
	var source OSRMResponse
	if err = json.NewDecoder(io.LimitReader(response.Body, 8<<20)).Decode(&source); err != nil || source.Code != "Ok" || len(source.Routes) == 0 {
		return straightLine(req)
	}
	route := source.Routes[0]
	if route.Distance == nil || route.Duration == nil || *route.Distance <= 0 || *route.Duration <= 0 ||
		route.Geometry.Type != "LineString" || len(route.Geometry.Coordinates) < 2 {
		return straightLine(req)
	}
	minutes := int64(math.Ceil(*route.Duration / 60))
	eta := fmt.Sprintf("%d mins", minutes)
	if minutes >= 60 {
		eta = fmt.Sprintf("%d hrs %d mins", minutes/60, minutes%60)
	}
	frontendResp := FrontendRouteResponse{
		Routing:        RoutingDetails{RequestedProfile: req.VehicleProfile, Provider: "osrm", EffectiveProfile: "driving", RouteKind: "road"},
		DistanceMeters: *route.Distance, DurationSeconds: *route.Duration, EtaFormatted: eta, Instructions: []RouteInstruction{},
	}
	frontendResp.Geometry.Type = route.Geometry.Type
	frontendResp.Geometry.Coordinates = route.Geometry.Coordinates
	lastIndex := 0
	for _, leg := range route.Legs {
		for _, step := range leg.Steps {
			instruction := strings.TrimSpace(fmt.Sprintf("%s %s %s", step.Maneuver.Type, step.Maneuver.Modifier, step.Name))
			if instruction == "" || step.Distance < 0 || step.Duration < 0 {
				continue
			}
			entry := RouteInstruction{Text: instruction, DistanceMeters: step.Distance, DurationSeconds: step.Duration}
			if len(step.Maneuver.Location) >= 2 && math.Abs(step.Maneuver.Location[0]) <= 180 && math.Abs(step.Maneuver.Location[1]) <= 90 {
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
	return frontendResp
}

// A line connecting the agreed points has neither road access information nor turn directions.
func straightLine(req FrontendRouteRequest) FrontendRouteResponse {
	result := FrontendRouteResponse{
		Routing:     RoutingDetails{RequestedProfile: req.VehicleProfile, Provider: "haversine", RouteKind: "straight_line"},
		Approximate: true, EtaFormatted: "Road ETA unavailable", Instructions: []RouteInstruction{},
	}
	result.Geometry.Type = "LineString"
	for i, point := range req.Waypoints {
		result.Geometry.Coordinates = append(result.Geometry.Coordinates, []float64{point.Longitude, point.Latitude})
		if i > 0 {
			previous := req.Waypoints[i-1]
			result.DistanceMeters += haversine(previous.Latitude, previous.Longitude, point.Latitude, point.Longitude)
		}
	}
	return result
}

func publishRouteEvent(routeHash, userID string, cacheHit bool, latencyMs int64) {
	event := RouteCalculatedEvent{RouteID: routeHash, Timestamp: time.Now().Format(time.RFC3339), UserId: userID, CacheHit: cacheHit, LatencyMs: latencyMs}
	select {
	case routeEvents <- event:
	default:
		log.Printf("route telemetry queue full; dropping analytics event")
	}
}

func runRouteEventPublisher() {
	for event := range routeEvents {
		payload, err := json.Marshal(event)
		if err != nil {
			continue
		}
		publishCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		err = kafkaWriter.WriteMessages(publishCtx, kafka.Message{Key: []byte(event.RouteID), Value: payload})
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
		log.Printf("[ERROR] Photon search request failed: %v", err)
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
		log.Printf("[ERROR] Photon reverse request failed: %v", err)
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
