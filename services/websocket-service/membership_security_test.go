package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestConcurrentMembershipDoesNotShareUserAuthorization(t *testing.T) {
	var calls atomic.Int32
	ready := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 2 {
			close(ready)
		}
		select {
		case <-ready:
		case <-time.After(time.Second):
		}
		json.NewEncoder(w).Encode(map[string]interface{}{"member": r.Header.Get("Authorization") == "Bearer member", "status": "ACCEPTED"})
	}))
	defer server.Close()
	t.Setenv("RIDE_SERVICE_URL", server.URL)
	oldHub := hub
	hub = newHub("")
	defer func() { hub = oldHub }()
	member := make(chan error, 1)
	outsider := make(chan error, 1)
	go func() {
		member <- verifyRideMembership(withBearerToken(context.Background(), "member"), "member", "concurrency-security")
	}()
	go func() {
		outsider <- verifyRideMembership(withBearerToken(context.Background(), "outsider"), "outsider", "concurrency-security")
	}()
	if err := <-member; err != nil {
		t.Fatal(err)
	}
	if err := <-outsider; err == nil {
		t.Fatal("outsider inherited member authorization")
	}
	if calls.Load() != 2 {
		t.Fatalf("caller identities were incorrectly coalesced: %d requests", calls.Load())
	}
}

func TestMemberCacheMemoryBound(t *testing.T) {
	cache := &L1Cache{items: make(map[string]cacheItem)}
	for i := 0; i < maxCacheEntries*3; i++ {
		cache.Set(time.Unix(int64(i), 0).String(), true, time.Hour)
	}
	if len(cache.items) > maxCacheEntries {
		t.Fatalf("cache grew to %d", len(cache.items))
	}
	cache.Set("expired", true, -time.Second)
	cache.Set("fresh", true, time.Hour)
	if _, exists := cache.items["expired"]; exists {
		t.Fatal("expired cache value retained on write")
	}
}

func TestMembershipCacheIsolatedBetweenSessions(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer accepted" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"member": true, "status": "ACCEPTED"})
	}))
	defer server.Close()
	t.Setenv("RIDE_SERVICE_URL", server.URL)
	for _, token := range []string{"accepted", "removed", "accepted"} {
		err := verifyRideMembership(withBearerToken(context.Background(), token), "same-user", "session-ride")
		if (err == nil) != (token == "accepted") {
			t.Fatal("membership shared across credentials")
		}
	}
}
