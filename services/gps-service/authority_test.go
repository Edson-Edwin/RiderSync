package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/ridersync/platform"
)

func TestAuthorityOnlyReadsLiveRideHash(t *testing.T) {
	t.Setenv("APP_ENV", "")
	t.Setenv("REALTIME_AUTHORITY_ENABLED", "true")
	ctx := context.Background()
	db := miniredis.RunT(t)
	s := newGPSStore(db.Addr())
	defer s.Close()
	if s.grid != nil || s.stop != nil {
		t.Fatal("authority reader initialized a background grid")
	}
	latest := platform.LivePrefix("ride") + ":latest"
	now := time.Now().UTC()
	add := func(key, user, ride string, age time.Duration, speed float64) {
		value, err := json.Marshal(LocationUpdate{UserID: user, RideID: ride, Timestamp: now.Add(-age), SpeedKmh: speed})
		if err != nil {
			t.Fatal(err)
		}
		db.HSet(latest, key, string(value))
	}
	add("active", "active", "ride", time.Minute, 0)
	add("stop", "stop", "ride", 0, -1)
	add("expired", "expired", "ride", 5*time.Minute, 1)
	add("future", "future", "ride", -time.Minute, 1)
	add("foreign", "foreign", "other", 0, 1)
	add("mismatch", "different", "ride", 0, 1)
	legacy := LocationUpdate{UserID: "stop", RideID: "ride", Timestamp: now}
	if err := s.SaveLocation(ctx, legacy); err == nil {
		t.Fatal("authority reader accepted a local write")
	}
	s.users.Store("stop", legacy)
	db.SAdd("ride:ride:riders", "stop")
	encoded, _ := json.Marshal(legacy)
	db.Set("rider:stop:loc", string(encoded))
	positions, err := s.readRidePositions(ctx, "ride")
	if err != nil || len(positions) != 1 || positions[0].UserID != "active" {
		t.Fatal("expected only the validated, current ride position")
	}
	db.HDel(latest, "active")
	if len(s.GetRidePositions(ctx, "ride")) != 0 || len(s.GetNearby(ctx, 0, 0, 5)) != 0 {
		t.Fatal("read old position after removal")
	}
	db.HSet(latest, "invalid", "{")
	if _, err := s.readRidePositions(ctx, "ride"); err == nil {
		t.Fatal("accepted corrupt state")
	}
	s.Close()
	if _, err := s.readRidePositions(ctx, "ride"); err == nil {
		t.Fatal("read stale fallback after storage failure")
	}
	local := newGPSStore("")
	defer local.Close()
	if _, err := local.readRidePositions(ctx, "ride"); err == nil {
		t.Fatal("authority accepted unconfigured storage")
	}
}

const acceptedBroadcast = `{"status":"broadcasted","ride_id":"ride","user_id":"member","distributed":true,"gps_persisted":true}`

func TestAuthorityForwardPreservesIdentityAndObservation(t *testing.T) {
	t.Setenv("APP_ENV", "")
	t.Setenv("REALTIME_AUTHORITY_ENABLED", "true")
	original := store
	store = newGPSStore("")
	t.Cleanup(func() { store.Close(); store = original })
	authorization := "Bearer " + makeTestJWT("member")
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != authorization {
			t.Error("original authorization was lost")
		}
		switch r.URL.Path {
		case "/api/v1/rides/ride/membership":
			w.Write([]byte(`{"member":true,"status":"ACCEPTED"}`))
		case "/api/v1/rides/revoked/membership":
			http.Error(w, "denied", http.StatusForbidden)
		case "/api/v1/ws/broadcast":
			calls.Add(1)
			var input locationUpload
			if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" ||
				json.NewDecoder(r.Body).Decode(&input) != nil || input.UserID != "member" ||
				input.RideID != "ride" || input.Timestamp.UnixNano() != 123456789 ||
				input.Session != "session" || !input.Start || input.Accuracy == nil || *input.Accuracy != 7.5 {
				t.Error("incorrect forward payload")
			}
			w.Write([]byte(acceptedBroadcast))
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	t.Setenv("REALTIME_URL", upstream.URL+"/")
	t.Setenv("RIDE_SERVICE_URL", upstream.URL)
	handler := gpsProtected(handleLocationIngest)
	for _, test := range []struct {
		body   string
		status int
	}{
		{`{"ride_id":"ride","user_id":"spoof","timestamp":"1970-01-01T00:00:00.123456789Z","accuracy":7.5,"sharing_session":"session","start_sharing":true}`, 202},
		{`{"ride_id":"revoked"}`, 403},
		{`{"ride_id":"ride","latitude":91}`, 400},
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/gps/location", strings.NewReader(test.body))
		req.Header.Set("Authorization", authorization)
		res := httptest.NewRecorder()
		handler(res, req)
		if res.Code != test.status {
			t.Fatalf("expected %d got %d", test.status, res.Code)
		}
	}
	if calls.Load() != 1 {
		t.Fatal("expected exactly one authorized write")
	}
	if _, ok := store.users.Load("member"); ok {
		t.Fatal("wrote a second copy")
	}
}

func TestAuthorityRequiresConfirmedCommit(t *testing.T) {
	t.Setenv("APP_ENV", "")
	if realtimeClient.Timeout != 2*time.Second {
		t.Fatal("unbounded upstream timeout")
	}
	for _, test := range []struct {
		name   string
		status int
		reply  string
		want   int
	}{
		{"accepted", 200, acceptedBroadcast, 200},
		{"partial", 202, acceptedBroadcast, 503},
		{"wrong status", 200, strings.Replace(acceptedBroadcast, "broadcasted", "queued", 1), 503},
		{"wrong user", 200, strings.Replace(acceptedBroadcast, "member", "other", 1), 503},
		{"wrong ride", 200, strings.Replace(acceptedBroadcast, `"ride"`, `"other"`, 1), 503},
		{"not persisted", 200, strings.Replace(acceptedBroadcast, "gps_persisted", "ignored", 1), 503},
		{"not distributed", 200, strings.Replace(acceptedBroadcast, "distributed", "ignored", 1), 503},
		{"trailing data", 200, acceptedBroadcast + "{}", 503},
		{"oversize", 200, acceptedBroadcast + strings.Repeat(" ", 4096), 503},
		{"redirect", 307, "", 503},
		{"invalid", 400, "", 400},
		{"expired", 401, "", 401},
		{"denied", 403, "", 403},
		{"failure", 500, "", 503},
	} {
		t.Run(test.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/api/v1/ws/broadcast" {
					t.Error("redirect followed")
				}
				w.Header().Set("Location", "/redirect")
				w.WriteHeader(test.status)
				w.Write([]byte(test.reply))
			}))
			defer upstream.Close()
			t.Setenv("REALTIME_URL", upstream.URL)
			input := locationUpload{LocationUpdate: LocationUpdate{RideID: "ride", UserID: "member"}}
			if got := forwardPosition(context.Background(), "Bearer synthetic", input); got != test.want {
				t.Fatalf("expected %d got %d", test.want, got)
			}
		})
	}
}

func TestAuthorityRejectsUntrustedOrigin(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	for _, target := range []string{"", "//example.org", "http://example.org", "https://example.org/prefix",
		"https://example.org?redirect=1", "https://user@example.org", "https://example.org#fragment"} {
		t.Setenv("REALTIME_URL", target)
		if broadcastEndpoint() != "" {
			t.Fatal("accepted invalid hosted origin")
		}
	}
	t.Setenv("REALTIME_URL", "https://example.org")
	if broadcastEndpoint() != "https://example.org/api/v1/ws/broadcast" {
		t.Fatal("unexpected trusted endpoint")
	}
}
