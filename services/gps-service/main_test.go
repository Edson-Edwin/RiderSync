package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"math"
	"testing"
	"time"
)

func TestHaversineKm(t *testing.T) {
	// Distance between Bengaluru (12.9716, 77.5946) and Nandi Hills (13.3702, 77.6835) is roughly 47-50 km
	dist := haversineKm(12.9716, 77.5946, 13.3702, 77.6835)
	if dist < 40.0 || dist > 60.0 {
		t.Errorf("Expected distance ~48 km, got %.2f km", dist)
	}

	// Identical points should return 0
	zeroDist := haversineKm(12.9716, 77.5946, 12.9716, 77.5946)
	if math.Abs(zeroDist) > 0.001 {
		t.Errorf("Expected 0 km for identical coordinates, got %.4f", zeroDist)
	}
}

func TestHandleLocationIngest(t *testing.T) {
	update := LocationUpdate{
		UserID:    "rider-in-101",
		RideID:    "ride-bengaluru-nandi",
		Latitude:  12.9716,
		Longitude: 77.5946,
		SpeedKmh:  60.0,
		Heading:   180.0,
		Timestamp: time.Now(),
	}

	body, _ := json.Marshal(update)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/gps/location", bytes.NewBuffer(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()

	handleLocationIngest(w, req)

	res := w.Result()
	if res.StatusCode != http.StatusAccepted {
		t.Fatalf("Expected status 202 Accepted, got %d", res.StatusCode)
	}

	var respMap map[string]interface{}
	json.NewDecoder(res.Body).Decode(&respMap)
	if respMap["status"] != "ingested" || respMap["user_id"] != "rider-in-101" {
		t.Errorf("Unexpected response payload: %v", respMap)
	}
}

func TestHandleLocationIngest_MissingUser(t *testing.T) {
	update := LocationUpdate{
		Latitude:  12.9716,
		Longitude: 77.5946,
	}

	body, _ := json.Marshal(update)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/gps/location", bytes.NewBuffer(body))
	w := httptest.NewRecorder()

	handleLocationIngest(w, req)

	if w.Result().StatusCode != http.StatusBadRequest {
		t.Errorf("Expected status 400 Bad Request for missing user_id, got %d", w.Result().StatusCode)
	}
}

func TestHandleNearbyQuery(t *testing.T) {
	// Ingest rider 1 (at Bengaluru 12.9716, 77.5946)
	loc1 := LocationUpdate{UserID: "rider-near", Latitude: 12.9716, Longitude: 77.5946}
	store.Lock()
	store.locations[loc1.UserID] = loc1
	store.Unlock()

	// Ingest rider 2 (at Delhi 28.6139, 77.2090 - ~1700 km away)
	loc2 := LocationUpdate{UserID: "rider-far", Latitude: 28.6139, Longitude: 77.2090}
	store.Lock()
	store.locations[loc2.UserID] = loc2
	store.Unlock()

	query := NearbyRidersRequest{
		Latitude:  12.9750,
		Longitude: 77.5900,
		RadiusKm:  10.0,
	}
	body, _ := json.Marshal(query)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/gps/nearby", bytes.NewBuffer(body))
	w := httptest.NewRecorder()

	handleNearbyQuery(w, req)

	if w.Result().StatusCode != http.StatusOK {
		t.Fatalf("Expected status 200 OK, got %d", w.Result().StatusCode)
	}

	var respMap map[string]interface{}
	json.NewDecoder(w.Result().Body).Decode(&respMap)

	count := int(respMap["count"].(float64))
	if count < 1 {
		t.Errorf("Expected at least 1 nearby rider, got %d", count)
	}
}
