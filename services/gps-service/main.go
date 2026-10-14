package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/ridersync/platform"
	"log"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"
	"golang.org/x/sync/singleflight"
)

type LocationUpdate struct {
	UserID    string    `json:"user_id"`
	RideID    string    `json:"ride_id"`
	Latitude  float64   `json:"latitude"`
	Longitude float64   `json:"longitude"`
	SpeedKmh  float64   `json:"speed_kmh"`
	Heading   float64   `json:"heading"`
	Timestamp time.Time `json:"timestamp"`
}

type NearbyRidersRequest struct {
	RideID    string  `json:"ride_id"`
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
	RadiusKm  float64 `json:"radius_km"`
}

type CheckOffRouteRequest struct {
	RideID          string  `json:"ride_id"`
	Latitude        float64 `json:"latitude"`
	Longitude       float64 `json:"longitude"`
	ThresholdMeters float64 `json:"threshold_meters"`
}

type CheckOffRouteResponse struct {
	IsOffRoute        bool `json:"is_off_route"`
	DistanceOffRouteM int  `json:"distance_off_route_meters"`
}

type RideServiceResponse struct {
	Waypoints []struct {
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
	} `json:"waypoints"`
}

type GPSStore struct {
	mu          sync.Mutex
	stop        chan struct{}
	closeOnce   sync.Once
	redisClient *redis.Client
	grid        *SpatialGrid
	users       sync.Map
}

func newGPSStore(redisAddr string) *GPSStore {
	s := &GPSStore{
		grid: newSpatialGrid(),
		stop: make(chan struct{}),
	}
	if strings.TrimSpace(redisAddr) != "" {
		options, err := platform.RedisOptions(redisAddr)
		if err != nil {
			log.Fatal(err)
		}
		rdb := redis.NewClient(options)
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := rdb.Ping(ctx).Err(); err != nil {
			log.Printf("Redis temporarily unavailable; retaining client for recovery")
		}
		s.redisClient = rdb
	}
	// Start a background goroutine that evicts stale riders from in-memory
	// structures every 60 seconds. Without this, every rider that ever sent
	// a GPS update stays in s.users and s.grid forever — a memory leak.
	go s.startCleanupTicker()
	return s
}

// startCleanupTicker runs every 60 seconds and removes riders whose last known
// location update is older than 10 minutes from both the sync.Map and SpatialGrid.
func (s *GPSStore) startCleanupTicker() {
	ticker := time.NewTicker(60 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-s.stop:
			return
		case <-ticker.C:
		}
		s.mu.Lock()
		staleThreshold := 10 * time.Minute
		var staleUsers []string
		s.users.Range(func(key, value interface{}) bool {
			loc := value.(LocationUpdate)
			if time.Since(loc.Timestamp) > staleThreshold {
				staleUsers = append(staleUsers, key.(string))
			}
			return true
		})
		for _, userID := range staleUsers {
			if val, ok := s.users.Load(userID); ok {
				loc := val.(LocationUpdate)
				s.grid.Remove(userID, loc.Latitude, loc.Longitude)
			}
			s.users.Delete(userID)
		}
		s.mu.Unlock()
		if len(staleUsers) > 0 {
			log.Printf("[INFO] GPS cleanup: evicted %d stale riders from in-memory store", len(staleUsers))
		}
	}
}

func (s *GPSStore) Close() {
	s.closeOnce.Do(func() {
		if s.stop != nil {
			close(s.stop)
		}
		if s.redisClient != nil {
			_ = s.redisClient.Close()
		}
	})
}

var store = newGPSStore(platform.Env("REDIS_URL", os.Getenv("REDIS_ADDR")))

func (s *GPSStore) SaveLocation(ctx context.Context, update LocationUpdate) error {
	if math.IsNaN(update.Latitude) || math.IsNaN(update.Longitude) || math.IsInf(update.Latitude, 0) || math.IsInf(update.Longitude, 0) || math.Abs(update.Latitude) > 90 || math.Abs(update.Longitude) > 180 {
		return fmt.Errorf("invalid coordinates")
	}
	if update.Timestamp.IsZero() {
		update.Timestamp = time.Now().UTC()
	}
	if update.Timestamp.After(time.Now().Add(30 * time.Second)) {
		return fmt.Errorf("future location timestamp")
	}
	s.mu.Lock()
	var oldLat, oldLon float64
	var hasOld bool
	if old, ok := s.users.Load(update.UserID); ok {
		oldLoc := old.(LocationUpdate)
		if oldLoc.Timestamp.After(update.Timestamp) {
			s.mu.Unlock()
			return nil
		}
		oldLat, oldLon = oldLoc.Latitude, oldLoc.Longitude
		hasOld = true
	}
	s.users.Store(update.UserID, update)
	s.grid.Set(update.UserID, update, oldLat, oldLon, hasOld)
	s.mu.Unlock()

	if s.redisClient == nil {
		return nil
	}

	payload, err := json.Marshal(update)
	if err != nil {
		return fmt.Errorf("marshal location payload: %w", err)
	}

	_, err = saveGPSLocation.Run(ctx, s.redisClient, []string{"rider:" + update.UserID + ":loc", "riders:geo", "ride:" + update.RideID + ":riders", "rider:" + update.UserID + ":ts"}, update.Timestamp.UnixMicro(), payload, update.Longitude, update.Latitude, update.UserID).Result()
	return err
}

func (s *GPSStore) GetNearby(ctx context.Context, lat, lon, radiusKm float64) []LocationUpdate {
	if s.redisClient != nil {
		geoResults, err := s.redisClient.GeoSearch(ctx, "riders:geo", &redis.GeoSearchQuery{
			Longitude:  lon,
			Latitude:   lat,
			Radius:     radiusKm,
			RadiusUnit: "km",
			Sort:       "ASC",
		}).Result()

		if err == nil {
			if len(geoResults) == 0 {
				return []LocationUpdate{}
			}

			keys := make([]string, len(geoResults))
			for i, uid := range geoResults {
				keys[i] = "rider:" + uid + ":loc"
			}

			rawVals, err := s.redisClient.MGet(ctx, keys...).Result()
			if err == nil {
				nearby := make([]LocationUpdate, 0, len(rawVals))
				var expired []interface{}
				for i, raw := range rawVals {
					if raw == nil {
						expired = append(expired, geoResults[i])
						continue
					}
					var loc LocationUpdate
					if err := json.Unmarshal([]byte(raw.(string)), &loc); err == nil {
						nearby = append(nearby, loc)
					}
				}
				if len(expired) > 0 {
					// One bounded Redis call, rather than a goroutine per stale rider.
					_ = s.redisClient.ZRem(ctx, "riders:geo", expired...).Err()
				}
				return nearby
			}
			log.Printf("[WARN] Redis MGet nearby failed: %v, falling back to in-memory", err)
		} else {
			log.Printf("[WARN] Redis GeoSearch failed: %v, falling back to in-memory", err)
		}
	}

	return s.grid.GetNearby(lat, lon, radiusKm)
}

func (s *GPSStore) GetRidePositions(ctx context.Context, rideID string) []LocationUpdate {
	if s.redisClient != nil {
		rideKey := "ride:" + rideID + ":riders"
		userIDs, err := s.redisClient.SMembers(ctx, rideKey).Result()
		if err == nil {
			if len(userIDs) == 0 {
				return []LocationUpdate{}
			}

			keys := make([]string, len(userIDs))
			for i, uid := range userIDs {
				keys[i] = "rider:" + uid + ":loc"
			}

			rawVals, err := s.redisClient.MGet(ctx, keys...).Result()
			if err == nil {
				rideRiders := make([]LocationUpdate, 0, len(rawVals))
				for _, raw := range rawVals {
					if raw == nil {
						continue
					}
					var loc LocationUpdate
					if err := json.Unmarshal([]byte(raw.(string)), &loc); err == nil {
						if loc.RideID == rideID {
							rideRiders = append(rideRiders, loc)
						}
					}
				}
				return rideRiders
			}
			log.Printf("[WARN] Redis MGet ride riders failed: %v, falling back to in-memory", err)
		} else {
			log.Printf("[WARN] Redis SMembers failed for ride %s: %v, falling back to in-memory", rideID, err)
		}
	}

	rideRiders := make([]LocationUpdate, 0)
	s.users.Range(func(key, value interface{}) bool {
		loc := value.(LocationUpdate)
		if loc.RideID == rideID && time.Since(loc.Timestamp) < 5*time.Minute {
			rideRiders = append(rideRiders, loc)
		}
		return true
	})
	return rideRiders
}

var jwtSecret string

func main() {
	if err := platform.ValidateWeb(); err != nil {
		log.Fatal(err)
	}
	rootCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	defer store.Close()
	port := os.Getenv("PORT")
	if port == "" {
		port = "8083"
	}

	jwtSecret = os.Getenv("JWT_SECRET")
	if jwtSecret == "" {
		log.Fatal("FATAL: JWT_SECRET environment variable must be set")
	}
	if len(jwtSecret) < 32 {
		log.Fatal("FATAL: JWT_SECRET must be at least 32 characters long")
	}

	redisAddr := platform.Env("REDIS_URL", os.Getenv("REDIS_ADDR"))
	if platform.Hosted() && redisAddr == "" {
		log.Fatal("REDIS_URL is required")
	}
	if store.redisClient == nil && redisAddr != "" {
		store.Close()
		store = newGPSStore(redisAddr)
	}

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "gps-service"})
	})

	http.HandleFunc("/api/v1/gps/location", gpsProtected(handleLocationIngest))
	http.HandleFunc("/api/v1/gps/nearby", gpsProtected(handleNearbyQuery))
	http.HandleFunc("/api/v1/gps/ride/", gpsProtected(handleRidePositions))
	http.HandleFunc("/api/v1/tracking/check-off-route", gpsProtected(handleCheckOffRoute))

	http.HandleFunc("/health/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if store.redisClient == nil || store.redisClient.Ping(ctx).Err() != nil {
			http.Error(w, "Redis unavailable", 503)
			return
		}
		w.Write([]byte(`{"status":"UP"}`))
	})
	consumerDone := make(chan struct{})
	go func() { defer close(consumerDone); startKafkaConsumer(rootCtx) }()

	log.Printf("Starting GPS Microservice on port %s...", port)
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           platform.CORS(http.DefaultServeMux),
		ReadHeaderTimeout: 5 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return rootCtx },
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		<-rootCtx.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}()
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("Server failed to start: %v", err)
	}
	stop()
	<-consumerDone
	<-shutdownDone
}

// verifyJWTAndGetUserID validates a Bearer JWT token and returns the user ID from the sub claim.
// Returns empty string on failure.
func verifyJWTAndGetUserID(authHeader string) string {
	return bearerUserID(authHeader, jwtSecret)
}

func handleLocationIngest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	// Authenticate: require a valid JWT and extract user ID from token (not from body)
	tokenUserID := verifyJWTAndGetUserID(r.Header.Get("Authorization"))
	if tokenUserID == "" {
		http.Error(w, "Unauthorized: valid Bearer token required", http.StatusUnauthorized)
		return
	}

	var update LocationUpdate
	if err := json.NewDecoder(r.Body).Decode(&update); err != nil {
		http.Error(w, "Invalid JSON body: "+err.Error(), http.StatusBadRequest)
		return
	}

	// Always use the user ID from the verified token — ignores any user_id in the request body.
	// This prevents a client from spoofing another user's GPS position.
	update.UserID = tokenUserID

	update.Timestamp = time.Now().UTC()
	if math.IsNaN(update.Latitude) || math.IsNaN(update.Longitude) || math.IsInf(update.Latitude, 0) || math.IsInf(update.Longitude, 0) || math.Abs(update.Latitude) > 90 || math.Abs(update.Longitude) > 180 {
		http.Error(w, "Invalid coordinates", http.StatusBadRequest)
		return
	}

	if err := store.SaveLocation(r.Context(), update); err != nil {
		http.Error(w, "Location storage unavailable", http.StatusServiceUnavailable)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"status":  "ingested",
		"user_id": update.UserID,
	})
}

func handleNearbyQuery(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost && r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req NearbyRidersRequest
	if r.Method == http.MethodPost {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
	} else {
		// Default query params
		req.RadiusKm = 10.0
		req.RideID = r.URL.Query().Get("ride_id")
	}

	if req.RadiusKm <= 0 {
		req.RadiusKm = 10.0
		req.RideID = r.URL.Query().Get("ride_id")
	}
	if math.Abs(req.Latitude) > 90 || math.Abs(req.Longitude) > 180 {
		http.Error(w, "Invalid coordinates", http.StatusBadRequest)
		return
	}

	nearby := store.GetNearby(r.Context(), req.Latitude, req.Longitude, math.Min(req.RadiusKm, 50))
	if req.RideID != "" {
		filtered := make([]LocationUpdate, 0, len(nearby))
		for _, loc := range nearby {
			if loc.RideID == req.RideID {
				filtered = append(filtered, loc)
			}
		}
		nearby = filtered
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"radius_km": req.RadiusKm,
		"count":     len(nearby),
		"riders":    nearby,
	})
}

func handleRidePositions(w http.ResponseWriter, r *http.Request) {
	rideID := r.URL.Path[len("/api/v1/gps/ride/"):]
	if rideID == "" {
		http.Error(w, "ride_id required", http.StatusBadRequest)
		return
	}

	rideRiders := store.GetRidePositions(r.Context(), rideID)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ride_id": rideID,
		"count":   len(rideRiders),
		"riders":  rideRiders,
	})
}

// haversineKm returns the great-circle distance in km between two lat/lon points.
// Used by the in-memory SpatialGrid (grid.go) for nearby-rider lookups when Redis is unavailable.
func haversineKm(lat1, lon1, lat2, lon2 float64) float64 {
	const R = 6371.0 // Radius of Earth in km
	dLat := (lat2 - lat1) * (math.Pi / 180.0)
	dLon := (lon2 - lon1) * (math.Pi / 180.0)
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*(math.Pi/180.0))*math.Cos(lat2*(math.Pi/180.0))*
			math.Sin(dLon/2)*math.Sin(dLon/2)
	c := 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
	return R * c
}

var (
	rideWaypointsGroup singleflight.Group
	httpClient         = &http.Client{Timeout: 15 * time.Second}
)

type Waypoint struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

func handleCheckOffRoute(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req CheckOffRouteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON body", http.StatusBadRequest)
		return
	}

	if req.ThresholdMeters <= 0 {
		req.ThresholdMeters = 100
	}

	var waypoints []Waypoint

	if cached, ok := localRideCache.Get(req.RideID); ok {
		waypoints = cached.([]Waypoint)
	} else {
		result, err, _ := rideWaypointsGroup.Do(req.RideID, func() (interface{}, error) {
			if store != nil && store.redisClient != nil {
				val, err := store.redisClient.Get(r.Context(), "ride:"+req.RideID+":waypoints").Result()
				if err == nil {
					var wps []Waypoint
					if json.Unmarshal([]byte(val), &wps) == nil {
						return wps, nil
					}
				}
			}

			request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, platform.Env("RIDE_SERVICE_URL", "http://ride-service:8082")+"/api/v1/rides/"+url.PathEscape(req.RideID), nil)
			if err != nil {
				return nil, err
			}
			request.Header.Set("Authorization", r.Header.Get("Authorization"))
			resp, err := httpClient.Do(request)
			if err != nil {
				return nil, fmt.Errorf("failed to get ride")
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return nil, fmt.Errorf("failed to get ride")
			}

			var rideResp RideServiceResponse
			if err := json.NewDecoder(resp.Body).Decode(&rideResp); err != nil {
				return nil, fmt.Errorf("invalid ride response")
			}

			var wps []Waypoint
			for _, wp := range rideResp.Waypoints {
				wps = append(wps, Waypoint{Latitude: wp.Latitude, Longitude: wp.Longitude})
			}

			if store != nil && store.redisClient != nil {
				if b, err := json.Marshal(wps); err == nil {
					store.redisClient.Set(r.Context(), "ride:"+req.RideID+":waypoints", b, 15*time.Minute)
				}
			}
			return wps, nil
		})

		if err != nil {
			http.Error(w, "Failed to get ride", http.StatusNotFound)
			return
		}
		waypoints = result.([]Waypoint)
		localRideCache.Set(req.RideID, waypoints, 1*time.Minute)
	}

	if len(waypoints) < 2 {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(CheckOffRouteResponse{IsOffRoute: false, DistanceOffRouteM: 0})
		return
	}

	minDist := math.MaxFloat64
	for i := 0; i < len(waypoints)-1; i++ {
		wp1 := waypoints[i]
		wp2 := waypoints[i+1]

		// AABB Early Exit Optimization (Bounding Box + padding)
		pad := 0.01 // ~1km padding
		minLat := math.Min(wp1.Latitude, wp2.Latitude) - pad
		maxLat := math.Max(wp1.Latitude, wp2.Latitude) + pad
		minLon := math.Min(wp1.Longitude, wp2.Longitude) - pad
		maxLon := math.Max(wp1.Longitude, wp2.Longitude) + pad

		if req.Latitude < minLat || req.Latitude > maxLat || req.Longitude < minLon || req.Longitude > maxLon {
			continue
		}

		dist := pointToSegmentDistMeters(req.Latitude, req.Longitude, wp1.Latitude, wp1.Longitude, wp2.Latitude, wp2.Longitude)
		if dist < minDist {
			minDist = dist
		}
	}

	isOffRoute := minDist > req.ThresholdMeters

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(CheckOffRouteResponse{
		IsOffRoute:        isOffRoute,
		DistanceOffRouteM: int(minDist),
	})
}

func pointToSegmentDistMeters(lat, lon, lat1, lon1, lat2, lon2 float64) float64 {
	R := 6371000.0
	latMean := (lat1 + lat2 + lat) / 3.0 * math.Pi / 180.0
	degToRad := math.Pi / 180.0

	x := (lon - lon1) * degToRad * R * math.Cos(latMean)
	y := (lat - lat1) * degToRad * R

	x2 := (lon2 - lon1) * degToRad * R * math.Cos(latMean)
	y2 := (lat2 - lat1) * degToRad * R

	v2 := x2*x2 + y2*y2
	if v2 == 0 {
		return math.Sqrt(x*x + y*y)
	}

	t := (x*x2 + y*y2) / v2
	if t < 0 {
		return math.Sqrt(x*x + y*y)
	} else if t > 1 {
		dx := x - x2
		dy := y - y2
		return math.Sqrt(dx*dx + dy*dy)
	}

	projX := t * x2
	projY := t * y2
	dx := x - projX
	dy := y - projY
	return math.Sqrt(dx*dx + dy*dy)
}

var saveGPSLocation = redis.NewScript(`
local old=tonumber(redis.call('GET',KEYS[4]) or '0')
if old>tonumber(ARGV[1]) then return 0 end
redis.call('SET',KEYS[4],ARGV[1],'EX',300)
redis.call('SET',KEYS[1],ARGV[2],'EX',300)
if math.abs(tonumber(ARGV[4]))<=85.05112878 then
 redis.call('GEOADD',KEYS[2],ARGV[3],ARGV[4],ARGV[5])
else redis.call('ZREM',KEYS[2],ARGV[5]) end
redis.call('SADD',KEYS[3],ARGV[5]);redis.call('EXPIRE',KEYS[3],86400)
return 1`)
