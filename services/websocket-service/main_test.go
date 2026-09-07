package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	jwt "github.com/golang-jwt/jwt/v5"
)

func makeTestToken(t *testing.T, userID string) string {
	t.Helper()
	secret := "test-secret-key-at-least-32-characters"
	old := os.Getenv("JWT_SECRET")
	if err := os.Setenv("JWT_SECRET", secret); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if old == "" {
			_ = os.Unsetenv("JWT_SECRET")
			return
		}
		_ = os.Setenv("JWT_SECRET", old)
	})

	claims := jwt.RegisteredClaims{
		Subject:   userID,
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(5 * time.Minute)),
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func TestBroadcastIngest_ValidMemberBroadcast(t *testing.T) {
	rideID := "ride-123"
	userID := "d3e1c8c0-5f5d-47c6-b13c-9f5da850a9d1"

	memberServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/rides/"+rideID+"/participants" {
			http.Error(w, "unexpected path", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode([]map[string]string{{"userId": userID}})
	}))
	defer memberServer.Close()

	oldURL := os.Getenv("RIDE_SERVICE_URL")
	if err := os.Setenv("RIDE_SERVICE_URL", memberServer.URL); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if oldURL == "" {
			_ = os.Unsetenv("RIDE_SERVICE_URL")
			return
		}
		_ = os.Setenv("RIDE_SERVICE_URL", oldURL)
	})

	clientChan := make(chan LocationBroadcast, 10)
	hub.Lock()
	if _, exists := hub.rooms[rideID]; !exists {
		hub.rooms[rideID] = make(map[*SSEClient]bool)
	}
	client := &SSEClient{ride: rideID, user: userID, ch: clientChan}
	hub.rooms[rideID][client] = true
	hub.Unlock()
	defer func() {
		hub.Lock()
		delete(hub.rooms[rideID], client)
		hub.Unlock()
	}()

	msg := LocationBroadcast{
		RideID:    rideID,
		UserID:    userID,
		Latitude:  34.2787,
		Longitude: 77.6047,
		SpeedKmh:  45.0,
		Heading:   90.0,
		Timestamp: time.Now().UTC(),
	}
	body, _ := json.Marshal(msg)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/ws/broadcast", bytes.NewBuffer(body))
	req.Header.Set("Authorization", "Bearer "+makeTestToken(t, userID))
	w := httptest.NewRecorder()

	handleBroadcastIngest(w, req)

	if w.Result().StatusCode != http.StatusOK {
		t.Fatalf("Expected status 200 OK, got %d", w.Result().StatusCode)
	}

	select {
	case received := <-clientChan:
		if received.UserID != userID || received.RideID != rideID {
			t.Errorf("Mismatch in received broadcast payload: %v", received)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("Timeout waiting for location broadcast on subscriber channel")
	}
}

func TestBroadcastIngest_RejectsNonMember(t *testing.T) {
	rideID := "ride-456"
	userID := "user-allowed"
	otherUser := "user-blocked"

	memberServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode([]map[string]string{{"userId": otherUser}})
	}))
	defer memberServer.Close()

	oldURL := os.Getenv("RIDE_SERVICE_URL")
	if err := os.Setenv("RIDE_SERVICE_URL", memberServer.URL); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if oldURL == "" {
			_ = os.Unsetenv("RIDE_SERVICE_URL")
			return
		}
		_ = os.Setenv("RIDE_SERVICE_URL", oldURL)
	})

	msg := LocationBroadcast{RideID: rideID, UserID: userID, Latitude: 12.5, Longitude: 15.2, Timestamp: time.Now().UTC()}
	body, _ := json.Marshal(msg)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/ws/broadcast", bytes.NewBuffer(body))
	req.Header.Set("Authorization", "Bearer "+makeTestToken(t, userID))
	w := httptest.NewRecorder()

	handleBroadcastIngest(w, req)

	if w.Result().StatusCode != http.StatusForbidden {
		t.Fatalf("Expected status 403 Forbidden, got %d", w.Result().StatusCode)
	}
}

func TestBroadcastIngest_RejectsInvalidCoordinate(t *testing.T) {
	msg := LocationBroadcast{RideID: "ride-789", UserID: "user-1", Latitude: 91, Longitude: 10, Timestamp: time.Now().UTC()}
	body, _ := json.Marshal(msg)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/ws/broadcast", bytes.NewBuffer(body))
	req.Header.Set("Authorization", "Bearer "+makeTestToken(t, "user-1"))
	w := httptest.NewRecorder()

	handleBroadcastIngest(w, req)

	if w.Result().StatusCode != http.StatusBadRequest {
		t.Fatalf("Expected status 400 Bad Request, got %d", w.Result().StatusCode)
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
