package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestBroadcastIngest(t *testing.T) {
	rideID := "ride-leh-ladakh-tour"
	clientChan := make(chan LocationBroadcast, 10)

	// Register channel in hub
	hub.Lock()
	if _, exists := hub.rooms[rideID]; !exists {
		hub.rooms[rideID] = make(map[chan LocationBroadcast]bool)
	}
	hub.rooms[rideID][clientChan] = true
	hub.Unlock()

	defer func() {
		hub.Lock()
		delete(hub.rooms[rideID], clientChan)
		hub.Unlock()
	}()

	msg := LocationBroadcast{
		RideID:    rideID,
		UserID:    "rider-007",
		Latitude:  34.2787,
		Longitude: 77.6047,
		SpeedKmh:  45.0,
		Heading:   90.0,
		Timestamp: time.Now(),
	}

	body, _ := json.Marshal(msg)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/ws/broadcast", bytes.NewBuffer(body))
	w := httptest.NewRecorder()

	handleBroadcastIngest(w, req)

	if w.Result().StatusCode != http.StatusOK {
		t.Fatalf("Expected status 200 OK, got %d", w.Result().StatusCode)
	}

	select {
	case received := <-clientChan:
		if received.UserID != "rider-007" || received.RideID != rideID {
			t.Errorf("Mismatch in received broadcast payload: %v", received)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("Timeout waiting for location broadcast on subscriber channel")
	}
}

func TestBroadcastIngest_MethodNotAllowed(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/ws/broadcast", nil)
	w := httptest.NewRecorder()

	handleBroadcastIngest(w, req)

	if w.Result().StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("Expected status 405 Method Not Allowed, got %d", w.Result().StatusCode)
	}
}
