package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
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
	req := httptest.NewRequest("GET", "/api/v1/gps/nearby?ride_id=private-ride", nil)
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
	req = httptest.NewRequest("GET", "/api/v1/gps/nearby?ride_id=private-ride", nil)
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

func TestRidePositionsUseCurrentAuthorizedRoster(t *testing.T) {
	previous := store
	redis := miniredis.RunT(t)
	store = newGPSStore(redis.Addr())
	t.Cleanup(func() { store.Close(); store = previous })
	if err := store.SaveLocation(context.Background(), LocationUpdate{
		UserID: "sender", RideID: "ride", GrantID: gpsTestGrant, Timestamp: time.Now(),
	}); err != nil {
		t.Fatal(err)
	}
	token := "Bearer " + makeTestJWT("viewer")
	status := http.StatusOK
	senders := []map[string]any{{"user_id": "sender", "grant_id": gpsTestGrant, "expires_at": time.Now().Add(time.Hour)}}
	calls := 0
	authority := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/api/v1/rides/ride/group-sharing/senders" || r.Header.Get("Authorization") != token {
			t.Error("unexpected authorization request")
		}
		w.WriteHeader(status)
		if status == http.StatusOK {
			_ = json.NewEncoder(w).Encode(senders)
		}
	}))
	defer authority.Close()
	t.Setenv("RIDE_SERVICE_URL", authority.URL)
	read := func(auth string, wantStatus, wantCount int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/gps/ride/ride", nil)
		req.Header.Set("Authorization", auth)
		w := httptest.NewRecorder()
		before := redis.CommandCount()
		handleRidePositions(w, req)
		if wantStatus != http.StatusOK && redis.CommandCount() != before {
			t.Error("rejected read accessed location storage")
		}
		if w.Code != wantStatus {
			t.Fatalf("status = %d, want %d", w.Code, wantStatus)
		}
		if wantStatus == http.StatusOK {
			var result struct{ Riders []LocationUpdate }
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result.Riders) != wantCount {
				t.Fatalf("expected %d authorized riders", wantCount)
			}
			for _, rider := range result.Riders {
				if rider.UserID != "sender" || rider.GrantID != "" {
					t.Fatal("unexpected rider or private grant in response")
				}
			}
		}
	}
	read("", http.StatusUnauthorized, 0)
	read(token, http.StatusOK, 1)
	senders = []map[string]any{}
	read(token, http.StatusOK, 0)
	status = http.StatusForbidden
	read(token, http.StatusForbidden, 0)
	status = http.StatusServiceUnavailable
	read(token, http.StatusServiceUnavailable, 0)
	if calls != 4 {
		t.Fatalf("got %d authority calls for four authenticated reads", calls)
	}
}
