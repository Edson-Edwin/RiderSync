package main

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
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
	store.SaveLocation(context.Background(), loc1)

	// Ingest rider 2 (at Delhi 28.6139, 77.2090 - ~1700 km away)
	loc2 := LocationUpdate{UserID: "rider-far", Latitude: 28.6139, Longitude: 77.2090}
	store.SaveLocation(context.Background(), loc2)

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

func TestDistributedMultiPodGPS(t *testing.T) {
	redisAddr := os.Getenv("REDIS_ADDR")
	if redisAddr == "" {
		redisAddr = "127.0.0.1:6379"
	}

	pod1Store := newGPSStore(redisAddr)
	if pod1Store.redisClient == nil {
		t.Skip("Redis is not available at", redisAddr, "skipping live distributed cluster test")
	}
	pod2Store := newGPSStore(redisAddr)
	if pod2Store.redisClient == nil {
		t.Skip("Redis is not available at", redisAddr)
	}

	ctx := context.Background()
	testRideID := "test-cross-pod-ride-" + time.Now().Format("150405")
	rider1ID := "dist-rider-bengaluru"
	rider2ID := "dist-rider-delhi"

	// Cleanup any previous keys
	_ = pod1Store.redisClient.ZRem(ctx, "riders:geo", rider1ID, rider2ID).Err()
	_ = pod1Store.redisClient.Del(ctx, "rider:"+rider1ID+":loc", "rider:"+rider2ID+":loc", "ride:"+testRideID+":riders").Err()

	// Pod 1 ingests Rider 1 in Bengaluru (12.9716, 77.5946)
	err := pod1Store.SaveLocation(ctx, LocationUpdate{
		UserID:    rider1ID,
		RideID:    testRideID,
		Latitude:  12.9716,
		Longitude: 77.5946,
		SpeedKmh:  45.0,
		Heading:   90.0,
		Timestamp: time.Now(),
	})
	if err != nil {
		t.Fatalf("Pod 1 failed to save location: %v", err)
	}

	// Pod 1 ingests Rider 2 in Delhi (28.6139, 77.2090)
	err = pod1Store.SaveLocation(ctx, LocationUpdate{
		UserID:    rider2ID,
		Latitude:  28.6139,
		Longitude: 77.2090,
		SpeedKmh:  30.0,
		Heading:   0.0,
		Timestamp: time.Now(),
	})
	if err != nil {
		t.Fatalf("Pod 1 failed to save location: %v", err)
	}

	// Now Pod 2 (which has NEVER seen Rider 1 in its local memory) executes queries:
	// 1. Nearby Query around Bengaluru (radius 15km)
	nearbyRiders := pod2Store.GetNearby(ctx, 12.9750, 77.5900, 15.0)
	foundRider1 := false
	for _, r := range nearbyRiders {
		if r.UserID == rider1ID {
			foundRider1 = true
		}
		if r.UserID == rider2ID {
			t.Errorf("Delhi rider unexpectedly found in Bengaluru nearby search")
		}
	}
	if !foundRider1 {
		t.Errorf("Pod 2 failed to find Rider 1 (ingested by Pod 1) in nearby search")
	}

	// 2. Ride Riders Query for testRideID
	ridePositions := pod2Store.GetRidePositions(ctx, testRideID)
	foundInRide := false
	for _, r := range ridePositions {
		if r.UserID == rider1ID {
			foundInRide = true
		}
	}
	if !foundInRide {
		t.Errorf("Pod 2 failed to find Rider 1 (ingested by Pod 1) in ride search")
	}

	// Clean up after test
	_ = pod1Store.redisClient.ZRem(ctx, "riders:geo", rider1ID, rider2ID).Err()
	_ = pod1Store.redisClient.Del(ctx, "rider:"+rider1ID+":loc", "rider:"+rider2ID+":loc", "ride:"+testRideID+":riders").Err()
}
