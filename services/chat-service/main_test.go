package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHandleMessages_PostAndGet(t *testing.T) {
	rideID := "ride-mumbai-goa-nh66"

	msgPayload := ChatMessage{
		RideID:    rideID,
		SenderID:  "rider-vikram",
		Content:   "Tea break at Chiplun on NH66!",
		Timestamp: time.Now(),
	}

	body, _ := json.Marshal(msgPayload)
	postReq := httptest.NewRequest(http.MethodPost, "/api/v1/chat/messages", bytes.NewBuffer(body))
	postW := httptest.NewRecorder()

	handleMessages(postW, postReq)

	if postW.Result().StatusCode != http.StatusCreated {
		t.Fatalf("Expected 201 Created on POST message, got %d", postW.Result().StatusCode)
	}

	// Retrieve messages via GET
	getReq := httptest.NewRequest(http.MethodGet, "/api/v1/chat/messages?ride_id="+rideID, nil)
	getW := httptest.NewRecorder()

	handleMessages(getW, getReq)

	if getW.Result().StatusCode != http.StatusOK {
		t.Fatalf("Expected 200 OK on GET messages, got %d", getW.Result().StatusCode)
	}

	var respMap map[string]interface{}
	json.NewDecoder(getW.Result().Body).Decode(&respMap)

	if respMap["ride_id"] != rideID {
		t.Errorf("Expected ride_id %s, got %v", rideID, respMap["ride_id"])
	}

	count := int(respMap["count"].(float64))
	if count < 1 {
		t.Errorf("Expected at least 1 message in chat history, got %d", count)
	}
}

func TestHandleMessages_MissingFields(t *testing.T) {
	msgPayload := ChatMessage{
		SenderID: "rider-incomplete",
		Content:  "Missing ride_id",
	}

	body, _ := json.Marshal(msgPayload)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/chat/messages", bytes.NewBuffer(body))
	w := httptest.NewRecorder()

	handleMessages(w, req)

	if w.Result().StatusCode != http.StatusBadRequest {
		t.Errorf("Expected 400 Bad Request for missing required fields, got %d", w.Result().StatusCode)
	}
}
