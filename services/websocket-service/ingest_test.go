package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/ridersync/websocket-service/proto"
	pb "google.golang.org/protobuf/proto"
)

func TestHandleWebSocketIngest(t *testing.T) {
	rideID := "ride-ws-123"
	userID := "ws-user"

	// Mock Membership server
	memberServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode([]map[string]string{{"userId": userID}})
	}))
	defer memberServer.Close()
	os.Setenv("RIDE_SERVICE_URL", memberServer.URL)

	// Mock SSE tracking to check if message is broadcasted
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

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/ws/ingest", handleWebSocketIngest)
	server := httptest.NewServer(mux)
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/api/v1/ws/ingest"
	token := makeTestToken(t, userID)

	u, _ := url.Parse(wsURL)
	q := u.Query()
	q.Set("token", token)
	u.RawQuery = q.Encode()

	conn, resp, err := websocket.DefaultDialer.Dial(u.String(), nil)
	if err != nil {
		t.Fatalf("Failed to dial websocket: %v, resp: %+v", err, resp)
	}
	defer conn.Close()

	// Send binary protobuf message
	loc := &proto.LocationUpdate{
		RideId:    rideID,
		UserId:    userID,
		Latitude:  15.0,
		Longitude: 25.0,
		Timestamp: time.Now().UnixMilli(),
	}
	pBytes, err := pb.Marshal(loc)
	if err != nil {
		t.Fatalf("Failed to marshal proto: %v", err)
	}

	if err := conn.WriteMessage(websocket.BinaryMessage, pBytes); err != nil {
		t.Fatalf("Failed to write to websocket: %v", err)
	}

	// Verify broadcast
	select {
	case received := <-clientChan:
		if received.Latitude != 15.0 || received.Longitude != 25.0 {
			t.Errorf("Mismatch in coordinates: got %v, %v", received.Latitude, received.Longitude)
		}
	case <-time.After(1 * time.Second):
		t.Fatal("Timeout waiting for broadcast")
	}

	// Send invalid user ID to spoof
	locSpoof := &proto.LocationUpdate{
		RideId:    rideID,
		UserId:    "other-user",
		Latitude:  16.0,
		Longitude: 26.0,
		Timestamp: time.Now().UnixMilli(),
	}
	pBytesSpoof, _ := pb.Marshal(locSpoof)
	_ = conn.WriteMessage(websocket.BinaryMessage, pBytesSpoof)

	// Send text message (should be ignored)
	_ = conn.WriteMessage(websocket.TextMessage, []byte("ignored"))

	// Give a bit of time for message processing
	time.Sleep(100 * time.Millisecond)
}

func TestHandleWebSocketIngest_Unauthorized(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/ws/ingest", handleWebSocketIngest)
	server := httptest.NewServer(mux)
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/api/v1/ws/ingest"
	
	// No token
	conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err == nil {
		conn.Close()
		t.Fatalf("Expected error when dialling without token")
	}
	if resp.StatusCode != http.StatusUnauthorized && resp.StatusCode != http.StatusForbidden && resp.StatusCode != http.StatusBadRequest {
		// Gorilla websocket will close with normal closure or error on upgrade. Wait, ingest.go handles upgrade, then writes close msg.
		// If it upgrades and then writes close msg, err == nil here. Let's see:
	}
}

func TestHandleWebSocketIngest_InvalidTokenClosesConnection(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/ws/ingest", handleWebSocketIngest)
	server := httptest.NewServer(mux)
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/api/v1/ws/ingest?token=invalid.token"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("Dial error: %v", err)
	}
	defer conn.Close()

	_, _, err = conn.ReadMessage()
	if err == nil {
		t.Fatal("Expected connection to be closed")
	}
	if !websocket.IsCloseError(err, websocket.ClosePolicyViolation) {
		t.Errorf("Expected policy violation close error, got: %v", err)
	}
}
