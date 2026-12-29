package main

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestGPSRoutesRequireMembership(t *testing.T) {
	status := 200
	member := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		if status == 200 && strings.HasSuffix(r.URL.Path, "/tracking-members") {
			w.Write([]byte(`["rider"]`))
		} else if status == 200 {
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

func TestGPSCurrentRosterFiltersRemovedSenderAndRevokedViewer(t *testing.T) {
	var calls atomic.Int32
	member := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/rides/ride/tracking-members" {
			http.NotFound(w, r)
			return
		}
		if calls.Add(1) == 1 {
			w.Write([]byte(`["rider","peer"]`))
			return
		}
		http.Error(w, "revoked", 403)
	}))
	defer member.Close()
	t.Setenv("RIDE_SERVICE_URL", member.URL)
	handler := gpsProtected(func(w http.ResponseWriter, r *http.Request) {
		points := visiblePositions(r.Context(), []LocationUpdate{{UserID: "removed"}, {UserID: "peer"}})
		if len(points) != 1 || points[0].UserID != "peer" {
			t.Fatal("roster leaked removed rider")
		}
		w.WriteHeader(204)
	})
	req := httptest.NewRequest("GET", "/api/v1/gps/ride/ride", nil)
	req.Header.Set("Authorization", "Bearer "+makeTestJWT("rider"))
	for _, expected := range []int{204, 403} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != expected {
			t.Fatalf("expected %d got %d", expected, w.Code)
		}
	}
}

func TestRosterLookupDoesNotShareAcrossCredentialsOrRides(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/rides/first/tracking-members" && r.Header.Get("Authorization") == "Bearer first" {
			close(entered)
			<-release
			w.Write([]byte(`["member"]`))
			return
		}
		http.Error(w, "revoked", http.StatusForbidden)
	}))
	defer server.Close()
	defer close(release)
	t.Setenv("RIDE_SERVICE_URL", server.URL)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { _, err := currentRoster(ctx, "first", "Bearer first"); done <- err }()
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("missing initial lookup")
	}
	for _, test := range [][2]string{{"first", "Bearer second"}, {"second", "Bearer first"}} {
		if _, err := currentRoster(context.Background(), test[0], test[1]); !errors.Is(err, errAccessDenied) {
			t.Fatal("roster grant shared across access boundary")
		}
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatal("cancellation not propagated")
		}
	case <-time.After(time.Second):
		t.Fatal("cancelled viewer remained blocked")
	}
}
