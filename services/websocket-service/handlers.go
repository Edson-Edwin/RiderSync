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
	"regexp"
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

var sessionPattern = regexp.MustCompile("^[a-zA-Z0-9_-]{1,64}$")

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
	var input struct {
		LocationBroadcast
		Session string `json:"sharing_session"`
		Start   bool   `json:"start_sharing"`
	}
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(&input); err != nil {
		http.Error(w, "Invalid or oversized JSON body", http.StatusBadRequest)
		return
	}
	var trailing interface{}
	if err := decoder.Decode(&trailing); err != io.EOF {
		http.Error(w, "One JSON object is required", http.StatusBadRequest)
		return
	}
	msg := input.LocationBroadcast
	if hub.authority && (input.Start || input.Session != "") {
		if !sessionPattern.MatchString(input.Session) || (input.Start && msg.SpeedKmh == -1) || msg.Timestamp.IsZero() {
			http.Error(w, "Invalid sharing session", http.StatusBadRequest)
			return
		}
		msg.session, msg.start = input.Session, input.Start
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
	broadcastErr := hub.Broadcast(withBearerToken(r.Context(), token), msg)
	if errors.Is(broadcastErr, errSuperseded) {
		http.Error(w, "Superseded observation", http.StatusConflict)
		return
	}
	if errors.Is(broadcastErr, errMembershipDenied) {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	if (broadcastErr != nil && hub.authority) || errors.Is(broadcastErr, errLocationCapacity) || (broadcastErr != nil && platform.Env("TELEMETRY_MODE", "kafka") == "redis") {
		http.Error(w, "Live tracking temporarily unavailable", http.StatusServiceUnavailable)
		return
	}
	telemetryErr := telemetry.Enqueue(msg)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{"status": "broadcasted", "ride_id": msg.RideID, "user_id": msg.UserID, "distributed": hub.redisClient != nil && broadcastErr == nil, "telemetry_queued": telemetry.writer != nil && telemetryErr == nil, "gps_persisted": (hub.authority || platform.Env("TELEMETRY_MODE", "kafka") == "redis") && broadcastErr == nil})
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
	members, err := trackingMembers(withBearerToken(r.Context(), token), ride)
	if err != nil {
		http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
		return
	}
	locations, err := hub.Snapshot(r.Context(), ride, includeOffline, includeOffline)
	if err != nil && (hub.authority || len(locations) == 0) {
		http.Error(w, "Live snapshot temporarily unavailable", http.StatusServiceUnavailable)
		return
	}
	if len(locations) > 0 {
		filtered := locations[:0]
		for _, loc := range locations {
			if members[loc.UserID] {
				filtered = append(filtered, loc)
			}
		}
		locations = filtered
	}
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
	opened := time.Now()
	if err := checkRideMembership(withBearerToken(r.Context(), token), claims.UserID, ride, !hub.authority); err != nil {
		http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
		return
	}
	streamCtx, cancel := context.WithCancel(r.Context())
	defer cancel()
	client := &SSEClient{user: claims.UserID, opened: opened, ride: ride, ch: make(chan LocationBroadcast, 1), close: cancel}
	if !hub.Register(client) {
		http.Error(w, "Live stream capacity reached", http.StatusServiceUnavailable)
		return
	}
	defer hub.Unregister(client)
	err = hub.refreshRide(streamCtx, ride)
	if err != nil {
		if hub.authority {
			http.Error(w, "Live snapshot unavailable", http.StatusServiceUnavailable)
			return
		}
		log.Printf("[WARN] Stream snapshot degraded: %v", err)
	}
	if streamCtx.Err() != nil || !time.Now().Before(claims.ExpiresAt.Time) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	controller := http.NewResponseController(w)
	var pulse <-chan time.Time
	lastData := time.Now()
	writePulse := func() error {
		_ = controller.SetWriteDeadline(time.Now().Add(5 * time.Second))
		if _, err := io.WriteString(w, "event: pulse\ndata: {}\n\n"); err != nil {
			return err
		}
		return controller.Flush()
	}
	if r.URL.Query().Get("pulse") == "1" {
		if writePulse() != nil {
			return
		}
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		pulse = ticker.C
	} else {
		flusher.Flush()
	}
	compact := r.URL.Query().Get("compact") == "1"
	tuple := compact && r.URL.Query().Get("batch") == "2"
	var frame, batch []byte
	// Reuse bounded scratch per stream. Never wait for a second fix.
	flushBatch := func() error {
		if len(batch) == 0 {
			return nil
		}
		batch = append(batch, ']', '\n', '\n')
		_, err := w.Write(batch)
		batch = batch[:0]
		// Do not pin a full-room snapshot for the lifetime of every connection.
		if cap(batch) > 4096 {
			batch = nil
		}
		return err
	}
	var revision uint64
	writeLocations := func(initial bool) error {
		updates := hub.locations.updates(ride, revision)
		if len(updates) == 0 {
			return nil
		}
		var members map[string]bool
		for _, state := range updates {
			if initial || state.msg.Offline {
				var err error
				members, err = trackingMembers(withBearerToken(streamCtx, token), ride)
				if err != nil {
					return err
				}
				break
			}
		}
		_ = controller.SetWriteDeadline(time.Now().Add(5 * time.Second))
		for _, state := range updates {
			if members != nil && !members[state.msg.UserID] {
				revision = state.revision
				continue
			}
			if streamCtx.Err() != nil || !time.Now().Before(claims.ExpiresAt.Time) {
				return errors.New("stream credentials expired")
			}
			var payload []byte
			if compact {
				payload = state.compactFrame(tuple)
			}
			if tuple && payload != nil && len(updates) > 1 {
				if len(batch) == 0 {
					batch = append(batch, "data: ["...)
				} else {
					batch = append(batch, ',')
				}
				batch = append(batch, payload[len("data: "):len(payload)-2]...)
				revision = state.revision
				if len(batch) >= 16*1024 {
					if err := flushBatch(); err != nil {
						return err
					}
				}
				continue
			}
			if err := flushBatch(); err != nil {
				return err
			}
			if payload == nil {
				frame, err = state.frame(frame, time.Now())
				if err != nil {
					return err
				}
				payload = frame
			}
			if _, err = w.Write(payload); err != nil {
				return err
			}
			revision = state.revision
		}
		if err := flushBatch(); err != nil {
			return err
		}
		lastData = time.Now()
		return controller.Flush()
	}
	if writeLocations(true) != nil {
		return
	}
	expiry := time.NewTimer(time.Until(claims.ExpiresAt.Time))
	defer expiry.Stop()
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-streamCtx.Done():
			return
		case <-expiry.C:
			return
		case tick := <-pulse:
			if streamCtx.Err() != nil || !time.Now().Before(claims.ExpiresAt.Time) {
				return
			}
			if tick.Sub(lastData) >= 500*time.Millisecond && writePulse() != nil {
				return
			}
		case <-ping.C:
			if streamCtx.Err() != nil || !time.Now().Before(claims.ExpiresAt.Time) {
				return
			}
			if err := checkRideMembership(withBearerToken(streamCtx, token), claims.UserID, ride, false); err != nil {
				return
			}
			if writeLocations(false) != nil {
				return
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
			if writeLocations(false) != nil {
				return
			}
		}
	}
}
