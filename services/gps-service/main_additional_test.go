package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
)

func TestVerifyJWTAndGetUserID(t *testing.T) {
	validToken := makeTestJWT("user-123")
	tests := []struct {
		name       string
		authHeader string
		expected   string
	}{
		{"valid token", "Bearer " + validToken, "user-123"},
		{"missing bearer", validToken, ""},
		{"empty header", "", ""},
		{"invalid format", "Bearer one.two", ""},
		{"invalid signature", "Bearer " + validToken + "bad", ""},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			userID := verifyJWTAndGetUserID(tt.authHeader)
			if userID != tt.expected {
				t.Errorf("expected %s, got %s", tt.expected, userID)
			}
		})
	}
}

func TestPointToSegmentDistMeters(t *testing.T) {
	// Point on the segment
	dist := pointToSegmentDistMeters(10.0, 10.0, 10.0, 0.0, 10.0, 20.0)
	if dist > 1.0 { // Allow small float error
		t.Errorf("expected distance ~0, got %f", dist)
	}

	// Point far away
	dist = pointToSegmentDistMeters(20.0, 10.0, 10.0, 0.0, 10.0, 20.0)
	if dist < 1000000 {
		t.Errorf("expected large distance, got %f", dist)
	}
}

func TestRedisGPSStore(t *testing.T) {
	s := miniredis.RunT(t)

	storeWithRedis := newGPSStore(s.Addr())
	ctx := context.Background()

	loc := LocationUpdate{
		UserID:    "user-redis",
		RideID:    "ride-redis",
		Latitude:  12.0,
		Longitude: 77.0,
		Timestamp: time.Now(),
	}

	err := storeWithRedis.SaveLocation(ctx, loc)
	if err != nil {
		t.Fatalf("failed to save location: %v", err)
	}

	// Test GetNearby
	nearby := storeWithRedis.GetNearby(ctx, 12.0, 77.0, 10.0)
	if len(nearby) != 1 || nearby[0].UserID != "user-redis" {
		t.Errorf("expected to find user-redis nearby, got %v", nearby)
	}

	// Test GetRidePositions
	ridePos := storeWithRedis.GetRidePositions(ctx, "ride-redis")
	if len(ridePos) != 1 || ridePos[0].UserID != "user-redis" {
		t.Errorf("expected to find user-redis in ride positions, got %v", ridePos)
	}
}

func TestHandleRidePositions(t *testing.T) {
	gpsConsentFixture(t)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/gps/ride/ride1", nil)
	req.Header.Set("Authorization", "Bearer "+makeTestJWT("rider"))
	w := httptest.NewRecorder()

	handleRidePositions(w, req)

	if w.Result().StatusCode != http.StatusOK {
		t.Errorf("Expected status 200 OK, got %d", w.Result().StatusCode)
	}

	var respMap map[string]interface{}
	json.NewDecoder(w.Result().Body).Decode(&respMap)
	if respMap["ride_id"] != "ride1" {
		t.Errorf("Expected ride1, got %v", respMap["ride_id"])
	}
}
