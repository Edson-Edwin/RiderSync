package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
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
		if r.URL.Path == "/api/v1/rides/"+rideID+"/group-sharing/"+testSharingGrant {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.URL.Path != "/api/v1/rides/"+rideID+"/membership" {
			http.Error(w, "unexpected path", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"member": r.Header.Get("Authorization") != "Bearer outsider", "status": "ACCEPTED"})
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
	if w.Code != http.StatusForbidden {
		t.Fatalf("precision upload without consent status=%d", w.Code)
	}
	req = httptest.NewRequest(http.MethodPost, "/api/v1/ws/broadcast", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+makeTestToken(t, userID))
	req.Header.Set("X-Ride-Sharing-Grant", testSharingGrant)
	w = httptest.NewRecorder()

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

	memberServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"member": false, "status": "REJECTED"})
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

func TestDistributedMultiPodBroadcast(t *testing.T) {
	// Start an in-memory Redis instance to simulate shared Redis infrastructure
	mr, err := miniredis.Run()
	if err != nil {
		t.Fatalf("Failed to start miniredis: %v", err)
	}
	defer mr.Close()

	// Simulate Pod 1 and Pod 2 as separate Hub instances connected to the same Redis
	pod1Hub := newHub(mr.Addr())
	pod2Hub := newHub(mr.Addr())

	rideID := "ride-cross-pod-1"
	userID1 := "rider-on-pod-1"
	userID2 := "rider-on-pod-2"

	clientChanPod2 := make(chan LocationBroadcast, 10)
	clientPod2 := &SSEClient{
		id:   "client-pod-2",
		ride: rideID,
		user: userID2,
		ch:   clientChanPod2,
	}

	// User B registers on Pod 2
	pod2Hub.Register(clientPod2)
	defer pod2Hub.Unregister(clientPod2)

	// Small wait to ensure Redis pub/sub subscription handshake completes
	time.Sleep(50 * time.Millisecond)

	// User A broadcasts location on Pod 1
	broadcastMsg := LocationBroadcast{
		RideID:    rideID,
		UserID:    userID1,
		Latitude:  12.9716,
		Longitude: 77.5946,
		SpeedKmh:  55.5,
		Heading:   180.0,
		Timestamp: time.Now().UTC(),
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	err = pod1Hub.Broadcast(ctx, broadcastMsg)
	if err != nil {
		t.Fatalf("Pod 1 failed to broadcast: %v", err)
	}

	// Verify that Pod 2 receives the broadcast from Pod 1 via Redis
	select {
	case received := <-clientChanPod2:
		if received.RideID != rideID || received.UserID != userID1 {
			t.Errorf("Pod 2 received unexpected payload: %+v", received)
		}
		if received.Latitude != broadcastMsg.Latitude || received.Longitude != broadcastMsg.Longitude {
			t.Errorf("Pod 2 coordinates mismatch: got (%f, %f), want (%f, %f)",
				received.Latitude, received.Longitude, broadcastMsg.Latitude, broadcastMsg.Longitude)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("Timeout: Pod 2 never received broadcast message published by Pod 1!")
	}
}

func TestGetConfig_And_Env(t *testing.T) {
	oldPort := os.Getenv("PORT")
	os.Setenv("PORT", "9999")
	defer os.Setenv("PORT", oldPort)

	cfg := getConfig()
	if cfg.Port != "9999" {
		t.Errorf("Expected port 9999, got %s", cfg.Port)
	}
}

func TestExtractBearerToken(t *testing.T) {
	tests := []struct {
		name       string
		authHeader string
		queryToken string
		want       string
	}{
		{"valid header", "Bearer abc123def", "", "abc123def"},
		{"missing prefix", "abc123def", "", ""},
		{"empty header but query", "", "queryToken123", "queryToken123"},
		{"empty both", "", "", ""},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/?token="+tc.queryToken, nil)
			if tc.authHeader != "" {
				req.Header.Set("Authorization", tc.authHeader)
			}
			got := extractBearerToken(req)
			if got != tc.want {
				t.Errorf("want %q, got %q", tc.want, got)
			}
		})
	}
}

func TestParseAuthToken(t *testing.T) {
	os.Setenv("JWT_SECRET", "test-secret-key-at-least-32-characters")
	validToken := makeTestToken(t, "user1")

	tests := []struct {
		name       string
		token      string
		wantErr    bool
		wantUserID string
	}{
		{"valid token", validToken, false, "user1"},
		{"empty token", "", true, ""},
		{"invalid token", "invalid.token.here", true, ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			claims, err := parseAuthToken(tc.token)
			if (err != nil) != tc.wantErr {
				t.Errorf("want error %v, got %v", tc.wantErr, err)
			}
			if !tc.wantErr && claims.UserID != tc.wantUserID {
				t.Errorf("want userID %v, got %v", tc.wantUserID, claims.UserID)
			}
		})
	}
}

func TestParseAuthTokenRequiresCurrentExpiry(t *testing.T) {
	secret := "test-secret-key-at-least-32-characters"
	t.Setenv("JWT_SECRET", secret)
	for _, expires := range []*jwt.NumericDate{nil, jwt.NewNumericDate(time.Now().Add(-time.Minute))} {
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{Subject: "rider", ExpiresAt: expires}).SignedString([]byte(secret))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := parseAuthToken(token); err == nil {
			t.Fatal("accepted missing or expired expiry")
		}
	}
}

func TestValidateLocationBroadcast(t *testing.T) {
	tests := []struct {
		name       string
		msg        LocationBroadcast
		authUserID string
		wantErr    bool
	}{
		{
			name:       "valid",
			msg:        LocationBroadcast{RideID: "r1", UserID: "u1", Latitude: 10, Longitude: 20, Timestamp: time.Now()},
			authUserID: "u1",
			wantErr:    false,
		},
		{
			name:       "missing ride",
			msg:        LocationBroadcast{UserID: "u1", Latitude: 10, Longitude: 20, Timestamp: time.Now()},
			authUserID: "u1",
			wantErr:    true,
		},
		{
			name:       "missing user",
			msg:        LocationBroadcast{RideID: "r1", Latitude: 10, Longitude: 20, Timestamp: time.Now()},
			authUserID: "u1",
			wantErr:    true,
		},
		{
			name:       "mismatched user",
			msg:        LocationBroadcast{RideID: "r1", UserID: "u1", Latitude: 10, Longitude: 20, Timestamp: time.Now()},
			authUserID: "u2",
			wantErr:    true,
		},
		{
			name:       "invalid latitude",
			msg:        LocationBroadcast{RideID: "r1", UserID: "u1", Latitude: 95, Longitude: 20, Timestamp: time.Now()},
			authUserID: "u1",
			wantErr:    true,
		},
		{
			name:       "invalid longitude",
			msg:        LocationBroadcast{RideID: "r1", UserID: "u1", Latitude: 10, Longitude: 190, Timestamp: time.Now()},
			authUserID: "u1",
			wantErr:    true,
		},
		{
			name:       "stale timestamp",
			msg:        LocationBroadcast{RideID: "r1", UserID: "u1", Latitude: 10, Longitude: 20, Timestamp: time.Now().Add(-5 * time.Minute)},
			authUserID: "u1",
			wantErr:    true,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			err := validateLocationBroadcast(&tc.msg, tc.authUserID)
			if (err != nil) != tc.wantErr {
				t.Errorf("want error %v, got %v", tc.wantErr, err)
			}
		})
	}
}

func TestVerifyRideMembership(t *testing.T) {
	rideID := "ride-mock"
	userID := "user-mock"

	memberServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/rides/"+rideID+"/membership" {
			http.Error(w, "unexpected path", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"member": r.Header.Get("Authorization") != "Bearer outsider", "status": "ACCEPTED"})
	}))
	defer memberServer.Close()

	os.Setenv("RIDE_SERVICE_URL", memberServer.URL)

	ctx := context.Background()
	err := verifyRideMembership(ctx, userID, rideID)
	if err != nil {
		t.Errorf("expected no error, got %v", err)
	}

	// Should be cached now
	err = verifyRideMembership(ctx, userID, rideID)
	if err != nil {
		t.Errorf("expected no error from cache, got %v", err)
	}

	err = verifyRideMembership(withBearerToken(ctx, "outsider"), "other-user", rideID)
	if err == nil {
		t.Errorf("expected error for non-member")
	}
}

func TestHubRegisterUnregister(t *testing.T) {
	h := newHub("")
	client := &SSEClient{ride: "ride1", user: "user1", ch: make(chan LocationBroadcast, 10)}

	h.Register(client)
	h.RLock()
	_, exists := h.rooms["ride1"][client]
	h.RUnlock()
	if !exists {
		t.Errorf("client not registered")
	}

	h.Unregister(client)
	h.RLock()
	_, exists = h.rooms["ride1"]
	h.RUnlock()
	if exists {
		t.Errorf("room should be deleted")
	}
}

func TestLocationAccuracyValidation(t *testing.T) {
	for _, value := range []float64{-1, 100001, 0, 5, 100} {
		msg := LocationBroadcast{RideID: "r1", UserID: "u1", Latitude: 10, Longitude: 20, Timestamp: time.Now(), Accuracy: &value}
		err := validateLocationBroadcast(&msg, "u1")
		if (err != nil) != (value < 0 || value > 100000) {
			t.Fatalf("accuracy %v: %v", value, err)
		}
	}
}
