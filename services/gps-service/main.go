package main

import (
	"encoding/json"
	"log"
	"math"
	"net/http"
	"os"
	"sync"
	"time"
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
	sync.RWMutex
	locations map[string]LocationUpdate
}

var store = &GPSStore{
	locations: make(map[string]LocationUpdate),
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8083"
	}

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "gps-service"})
	})

	http.HandleFunc("/api/v1/gps/location", handleLocationIngest)
	http.HandleFunc("/api/v1/gps/nearby", handleNearbyQuery)
	http.HandleFunc("/api/v1/gps/ride/", handleRidePositions)
	http.HandleFunc("/api/v1/tracking/check-off-route", handleCheckOffRoute)

	log.Printf("Starting GPS Microservice on port %s...", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		log.Fatalf("Server failed to start: %v", err)
	}
}

func handleLocationIngest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var update LocationUpdate
	if err := json.NewDecoder(r.Body).Decode(&update); err != nil {
		http.Error(w, "Invalid JSON body: "+err.Error(), http.StatusBadRequest)
		return
	}

	if update.UserID == "" {
		http.Error(w, "user_id is required", http.StatusBadRequest)
		return
	}

	if update.Timestamp.IsZero() {
		update.Timestamp = time.Now()
	}

	store.Lock()
	store.locations[update.UserID] = update
	store.Unlock()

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
	}

	if req.RadiusKm <= 0 {
		req.RadiusKm = 10.0
	}

	store.RLock()
	defer store.RUnlock()

	nearby := make([]LocationUpdate, 0)
	for _, loc := range store.locations {
		dist := haversineKm(req.Latitude, req.Longitude, loc.Latitude, loc.Longitude)
		if dist <= req.RadiusKm {
			nearby = append(nearby, loc)
		}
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

	store.RLock()
	defer store.RUnlock()

	rideRiders := make([]LocationUpdate, 0)
	for _, loc := range store.locations {
		if loc.RideID == rideID {
			rideRiders = append(rideRiders, loc)
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ride_id": rideID,
		"count":   len(rideRiders),
		"riders":  rideRiders,
	})
}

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

	resp, err := http.Get("http://ride-service:8082/api/v1/rides/" + req.RideID)
	if err != nil || resp.StatusCode != http.StatusOK {
		http.Error(w, "Failed to get ride", http.StatusNotFound)
		return
	}
	defer resp.Body.Close()

	var rideResp RideServiceResponse
	if err := json.NewDecoder(resp.Body).Decode(&rideResp); err != nil {
		http.Error(w, "Invalid ride response", http.StatusInternalServerError)
		return
	}

	if len(rideResp.Waypoints) < 2 {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(CheckOffRouteResponse{IsOffRoute: false, DistanceOffRouteM: 0})
		return
	}

	minDist := math.MaxFloat64
	for i := 0; i < len(rideResp.Waypoints)-1; i++ {
		wp1 := rideResp.Waypoints[i]
		wp2 := rideResp.Waypoints[i+1]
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
