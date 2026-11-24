package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestGPSRoutesRequireMembership(t *testing.T) {
	status := 200
	member := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		if status == 200 {
			w.Write([]byte(`{"member":true,"status":"ACCEPTED"}`))
		}
	}))
	defer member.Close()
	t.Setenv("RIDE_SERVICE_URL", member.URL)
	called := false
	handler := gpsProtected(func(w http.ResponseWriter, r *http.Request) { called = true; w.WriteHeader(204) })
	req := httptest.NewRequest("GET", "/api/v1/gps/ride/private-ride", nil)
	w := httptest.NewRecorder()
	handler(w, req)
	if w.Code != 401 || called {
		t.Fatal("unauthenticated location read allowed")
	}
	req = httptest.NewRequest("POST", "/api/v1/gps/location", bytes.NewBufferString(`{"ride_id":"private-ride"}`))
	req.Header.Set("Authorization", "Bearer "+makeTestJWT("rider"))
	status = 403
	w = httptest.NewRecorder()
	handler(w, req)
	if w.Code != 403 || called {
		t.Fatal("nonmember location accepted")
	}
	status = 503
	req = httptest.NewRequest("GET", "/api/v1/gps/ride/private-ride", nil)
	req.Header.Set("Authorization", "Bearer "+makeTestJWT("rider"))
	w = httptest.NewRecorder()
	handler(w, req)
	if w.Code != 503 || called {
		t.Fatal("outage treated as membership denial")
	}
	status = 200
	w = httptest.NewRecorder()
	handler(w, req)
	if w.Code != 204 || !called {
		t.Fatal("accepted member rejected")
	}
}

const gpsTestGrant = "f4e998c9-fde6-4fea-83a1-9a4394e7622c"

func gpsConsentFixture(t *testing.T) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{{
			"user_id": "rider-near", "grant_id": gpsTestGrant, "expires_at": time.Now().Add(time.Hour),
		}})
	}))
	t.Cleanup(server.Close)
	t.Setenv("RIDE_SERVICE_URL", server.URL)
}
