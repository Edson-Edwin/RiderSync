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
