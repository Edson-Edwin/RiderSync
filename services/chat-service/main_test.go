package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestHandleMessages_FullCoverage(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/participants") {
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`[]`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"member":true,"status":"ACCEPTED"}`))
	}))
	defer srv.Close()
	t.Setenv("RIDE_SERVICE_URL", srv.URL)
	token := validAuthToken(t, "rider-1", time.Now().Add(time.Hour))
	// 1. Post valid message
	msgPayload := ChatMessage{
		RideID:    "test-ride-1",
		SenderID:  "rider-1",
		Content:   "Hello World",
		Timestamp: time.Now(),
	}
	body, _ := json.Marshal(msgPayload)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/chat/messages", bytes.NewBuffer(body))
	w := httptest.NewRecorder()
	req.Header.Set("Authorization", "Bearer "+token)
	handleMessages(w, req)
	if w.Result().StatusCode != http.StatusCreated {
		t.Fatalf("Expected 201, got %d", w.Result().StatusCode)
	}

	// 2. Post invalid JSON
	req = httptest.NewRequest(http.MethodPost, "/api/v1/chat/messages", bytes.NewBuffer([]byte("{invalid json}")))
	w = httptest.NewRecorder()
	req.Header.Set("Authorization", "Bearer "+token)
	handleMessages(w, req)
	if w.Result().StatusCode != http.StatusBadRequest {
		t.Errorf("Expected 400 for invalid JSON, got %d", w.Result().StatusCode)
	}

	// 3. Post missing required fields
	msgPayload.RideID = ""
	body, _ = json.Marshal(msgPayload)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/chat/messages", bytes.NewBuffer(body))
	w = httptest.NewRecorder()
	req.Header.Set("Authorization", "Bearer "+token)
	handleMessages(w, req)
	if w.Result().StatusCode != http.StatusBadRequest {
		t.Errorf("Expected 400 for missing RideID, got %d", w.Result().StatusCode)
	}

	// 4. GET valid messages
	req = httptest.NewRequest(http.MethodGet, "/api/v1/chat/messages?ride_id=test-ride-1", nil)
	w = httptest.NewRecorder()
	req.Header.Set("Authorization", "Bearer "+token)
	handleMessages(w, req)
	if w.Result().StatusCode != http.StatusOK {
		t.Errorf("Expected 200, got %d", w.Result().StatusCode)
	}
	var resp map[string]interface{}
	json.NewDecoder(w.Result().Body).Decode(&resp)
	if resp["ride_id"] != "test-ride-1" {
		t.Errorf("Expected ride_id=test-ride-1")
	}
	count := int(resp["count"].(float64))
	if count < 1 {
		t.Errorf("Expected at least 1 message")
	}

	// 5. GET missing ride_id
	req = httptest.NewRequest(http.MethodGet, "/api/v1/chat/messages", nil)
	w = httptest.NewRecorder()
	req.Header.Set("Authorization", "Bearer "+token)
	handleMessages(w, req)
	if w.Result().StatusCode != http.StatusBadRequest {
		t.Errorf("Expected 400 for missing ride_id, got %d", w.Result().StatusCode)
	}

	// 6. Unknown method
	req = httptest.NewRequest(http.MethodPut, "/api/v1/chat/messages", nil)
	w = httptest.NewRecorder()
	req.Header.Set("Authorization", "Bearer "+token)
	handleMessages(w, req)
	if w.Result().StatusCode != http.StatusMethodNotAllowed {
		t.Errorf("Expected 405 Method Not Allowed, got %d", w.Result().StatusCode)
	}
}
