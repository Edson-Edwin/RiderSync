package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"github.com/ridersync/platform"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func handleClock(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// Time is public (as with HTTP Date); GPS reads/writes still authenticate.
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]string{"server_time": time.Now().UTC().Format("2006-01-02T15:04:05.000Z")})
}

func handleBroadcastIngest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	token := extractBearerToken(r)
	claims, err := parseAuthToken(token)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	var msg LocationBroadcast
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(&msg); err != nil {
		http.Error(w, "Invalid or oversized JSON body", http.StatusBadRequest)
		return
	}
	var trailing interface{}
	if err := decoder.Decode(&trailing); err != io.EOF {
		http.Error(w, "One JSON object is required", http.StatusBadRequest)
		return
	}
	if msg.UserID == "" {
		msg.UserID = claims.UserID
	}
	if err := validateLocationBroadcast(&msg, claims.UserID); err != nil {
		// Diagnose rejected uploads without logging coordinates, tokens or names.
		log.Printf("GPS upload rejected: rider=%x reason=%q timestamp_age_seconds=%.1f", sha256.Sum256([]byte(claims.UserID)), err.Error(), time.Since(msg.Timestamp).Seconds())
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := verifyRideMembership(withBearerToken(r.Context(), token), claims.UserID, msg.RideID); err != nil {
		http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
		return
	}
	msg.SharingRemaining = nil
	if msg.SpeedKmh != -1 {
		msg.GrantID = r.Header.Get(platform.RideSharingGrantHeader)
		if err := platform.CheckRideLocationGrant(r.Context(), httpClient, getConfig().RideServiceURL, r.Header.Get("Authorization"), msg.RideID, msg.GrantID); err != nil {
			status := http.StatusServiceUnavailable
			if errors.Is(err, platform.ErrSharingDenied) {
				status = http.StatusForbidden
			}
			http.Error(w, http.StatusText(status), status)
			return
		}
	} else {
		msg.GrantID = ""
	}
	broadcastErr := hub.Broadcast(r.Context(), msg)
	if errors.Is(broadcastErr, errLocationCapacity) || (broadcastErr != nil && platform.Env("TELEMETRY_MODE", "kafka") == "redis") {
		http.Error(w, "Live tracking temporarily unavailable", http.StatusServiceUnavailable)
		return
	}
	telemetryErr := telemetry.Enqueue(msg)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{"status": "broadcasted", "ride_id": msg.RideID, "user_id": msg.UserID, "distributed": hub.redisClient != nil && broadcastErr == nil, "telemetry_queued": telemetry.writer != nil && telemetryErr == nil, "gps_persisted": platform.Env("TELEMETRY_MODE", "kafka") == "redis" && broadcastErr == nil})
}

func handleLiveLocations(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	token := extractBearerToken(r)
	_, err := parseAuthToken(token)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	ride := strings.TrimSpace(r.URL.Query().Get("ride_id"))
	includeOffline := r.URL.Query().Get("include_offline") == "true"
	senders, err := platform.RideLocationSenders(r.Context(), httpClient, getConfig().RideServiceURL, "Bearer "+token, ride)
	if err != nil {
		http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
		return
	}
	locations, err := hub.Snapshot(r.Context(), ride, includeOffline, includeOffline)
	if err != nil && len(locations) == 0 {
		http.Error(w, "Live snapshot temporarily unavailable", http.StatusServiceUnavailable)
		return
	}
	filtered := locations[:0]
	now := time.Now()
	for _, loc := range locations {
		if senders[loc.UserID].Allows(loc.GrantID, now) && loc.SpeedKmh != -1 {
			loc = publicLocation(loc, senders[loc.UserID], now)
			filtered = append(filtered, loc)
		}
	}
	locations = filtered
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(locations)
}

func handleSSETrackingStream(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "Streaming unsupported", http.StatusInternalServerError)
		return
	}
	token := extractBearerToken(r)
	claims, err := parseAuthToken(token)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	ride := strings.TrimSpace(r.URL.Query().Get("ride_id"))
	if err := verifyRideMembership(withBearerToken(r.Context(), token), claims.UserID, ride); err != nil {
		http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
		return
	}
	streamCtx, cancel := context.WithCancel(r.Context())
	defer cancel()
	client := &SSEClient{id: strconv.FormatInt(time.Now().UnixNano(), 10), ride: ride, user: claims.UserID, ch: make(chan LocationBroadcast, 1), close: cancel}
	if !hub.Register(client) {
		http.Error(w, "Live stream capacity reached", http.StatusServiceUnavailable)
		return
	}
	defer hub.Unregister(client)
	_, err = hub.Snapshot(streamCtx, ride, true)
	if err != nil {
		log.Printf("[WARN] Stream snapshot degraded: %v", err)
	}
	if !time.Now().Before(claims.ExpiresAt.Time) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()
	var revision uint64
	sent := make(map[string]string)
	writeLocations := func() error {
		updates := hub.locations.updates(ride, revision)
		senders, err := platform.RideLocationSenders(streamCtx, httpClient, getConfig().RideServiceURL, "Bearer "+token, ride)
		if err != nil {
			return err
		}
		write := func(msg LocationBroadcast) error {
			if !time.Now().Before(claims.ExpiresAt.Time) {
				return errors.New("stream credentials expired")
			}
			msg = publicLocation(msg, senders[msg.UserID], time.Now())
			payload, err := json.Marshal(msg)
			if err != nil {
				return err
			}
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(5 * time.Second))
			_, err = w.Write([]byte("data: " + string(payload) + "\n\n"))
			return err
		}
		now := time.Now()
		for user, grant := range sent {
			if !senders[user].Allows(grant, now) {
				if err := write(LocationBroadcast{UserID: user, RideID: ride, SpeedKmh: -1, Timestamp: now}); err != nil {
					return err
				}
				delete(sent, user)
			}
		}
		for _, state := range updates {
			msg := state.msg
			revision = state.revision
			if msg.SpeedKmh == -1 {
				if _, ok := sent[msg.UserID]; !ok {
					continue
				}
				delete(sent, msg.UserID)
			} else {
				if !senders[msg.UserID].Allows(msg.GrantID, time.Now()) {
					continue
				}
				sent[msg.UserID] = msg.GrantID
			}
			if err := write(msg); err != nil {
				return err
			}
		}
		flusher.Flush()
		return nil
	}
	if writeLocations() != nil {
		return
	}
	expiry := time.NewTimer(time.Until(claims.ExpiresAt.Time))
	defer expiry.Stop()
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	// Batch GPS bursts before checking fresh, viewer-scoped consent once for delivery.
	// Credential expiry and disconnect remain independent of the batching window.
	burst := time.NewTimer(time.Hour)
	burst.Stop()
	defer burst.Stop()
	var pending <-chan time.Time
	for {
		select {
		case <-streamCtx.Done():
			return
		case <-expiry.C:
			return
		case <-ping.C:
			if !time.Now().Before(claims.ExpiresAt.Time) {
				return
			}
			if err := checkRideMembership(withBearerToken(streamCtx, token), claims.UserID, ride, false); err != nil {
				return
			}
			if _, err := hub.Snapshot(streamCtx, ride, true); err == nil {
				if writeLocations() != nil {
					return
				}
			}
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(5 * time.Second))
			if _, err := w.Write([]byte(": ping\n\n")); err != nil {
				return
			}
			flusher.Flush()
		case _, ok := <-client.ch:
			if !ok || !time.Now().Before(claims.ExpiresAt.Time) {
				return
			}
			if pending == nil {
				burst.Reset(200 * time.Millisecond)
				pending = burst.C
			}
		case <-pending:
			pending = nil
			if writeLocations() != nil {
				return
			}
		}
	}
}

func publicLocation(msg LocationBroadcast, sender platform.LocationSender, now time.Time) LocationBroadcast {
	msg.GrantID = ""
	msg.SharingRemaining = nil
	if msg.SpeedKmh != -1 {
		remaining := max(0, sender.ExpiresAt.Sub(now).Seconds())
		msg.SharingRemaining = &remaining
	}
	return msg
}
