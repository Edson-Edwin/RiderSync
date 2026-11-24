package main

import (
	"context"
	"github.com/ridersync/platform"
	"log"
	"net/http"
	"time"

	"github.com/gorilla/websocket"
	"github.com/ridersync/websocket-service/proto"
	"github.com/segmentio/kafka-go"
	pb "google.golang.org/protobuf/proto"
)

var (
	upgrader = websocket.Upgrader{
		CheckOrigin: func(r *http.Request) bool {
			return platform.AllowedOrigin(r.Header.Get("Origin"))
		},
	}
)

func makeTelemetryWriter() *kafka.Writer {
	transport, err := platform.Transport()
	if err != nil {
		log.Fatal(err)
	}
	return &kafka.Writer{
		Addr: kafka.TCP(platform.Brokers()...), Topic: platform.Env("TELEMETRY_TOPIC", "ride-telemetry"), Balancer: &kafka.Hash{},
		RequiredAcks: kafka.RequireAll, Async: false,
		// Retry in our bounded latest-state queue. A single broker attempt must
		// finish before the outer send deadline; otherwise timed-out internal
		// batches could accumulate behind the application's bounded queue.
		MaxAttempts: 1, ReadTimeout: time.Second, WriteTimeout: time.Second,
		BatchSize: 64, BatchBytes: 32 << 10, BatchTimeout: 5 * time.Millisecond,
		Transport: transport,
	}
}

func configuredTelemetry() *telemetryPublisher {
	mode, err := platform.TelemetryMode()
	if err != nil {
		log.Fatal(err)
	}
	if mode == "redis" {
		return newTelemetryPublisher(nil, 0)
	}
	return newTelemetryPublisher(makeTelemetryWriter(), 1024)
}

var telemetry = configuredTelemetry()

func websocketReadDeadline(expires time.Time) time.Time {
	deadline := time.Now().Add(90 * time.Second)
	if expires.Before(deadline) {
		return expires
	}
	return deadline
}

var ingestSlots = make(chan struct{}, 128)

func handleWebSocketIngest(w http.ResponseWriter, r *http.Request) {
	select {
	case ingestSlots <- struct{}{}:
		defer func() { <-ingestSlots }()
	default:
		http.Error(w, "Live ingest capacity reached", 503)
		return
	}
	token := extractBearerToken(r)
	claims, err := parseAuthToken(token)
	if err != nil {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()
	stopCancel := context.AfterFunc(r.Context(), func() { _ = conn.Close() })
	defer stopCancel()
	pingDone := make(chan struct{})
	defer close(pingDone)
	go func() {
		ticker := time.NewTicker(25 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-pingDone:
				return
			case <-r.Context().Done():
				return
			case <-ticker.C:
				if conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)) != nil {
					_ = conn.Close()
					return
				}
			}
		}
	}()
	conn.SetReadLimit(4096)
	_ = conn.SetReadDeadline(websocketReadDeadline(claims.ExpiresAt.Time))
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(websocketReadDeadline(claims.ExpiresAt.Time)) })

	for {
		messageType, p, err := conn.ReadMessage()
		if err != nil {
			if websocket.IsUnexpectedCloseError(err, websocket.CloseGoingAway, websocket.CloseAbnormalClosure) {
				log.Printf("Ingest websocket error: %v", err)
			}
			break
		}

		if messageType != websocket.BinaryMessage {
			continue // We only accept binary Protobuf messages
		}

		_ = conn.SetReadDeadline(websocketReadDeadline(claims.ExpiresAt.Time))
		if claims.ExpiresAt == nil || !time.Now().Before(claims.ExpiresAt.Time) {
			return
		}
		var loc proto.LocationUpdate
		if err := pb.Unmarshal(p, &loc); err != nil {
			_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "invalid telemetry payload"), time.Now().Add(time.Second))
			return
		}

		if loc.UserId != claims.UserID {
			_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "user identity mismatch"), time.Now().Add(time.Second))
			return
		}

		if err := verifyRideMembership(withBearerToken(r.Context(), token), claims.UserID, loc.RideId); err != nil {
			code := websocket.ClosePolicyViolation
			if membershipStatus(err) == http.StatusServiceUnavailable {
				code = websocket.CloseTryAgainLater
			}
			_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, "ride membership unavailable or denied"), time.Now().Add(time.Second))
			return
		}

		msg := LocationBroadcast{
			UserID:    loc.UserId,
			RideID:    loc.RideId,
			Latitude:  loc.Latitude,
			Longitude: loc.Longitude,
			SpeedKmh:  loc.SpeedKmh,
			Heading:   loc.Heading,
			Timestamp: time.UnixMilli(loc.Timestamp),
		}

		if err := validateLocationBroadcast(&msg, claims.UserID); err != nil {
			_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, err.Error()), time.Now().Add(time.Second))
			return
		}

		if msg.SpeedKmh != -1 {
			msg.GrantID = r.Header.Get(platform.RideSharingGrantHeader)
			if err := platform.CheckRideLocationGrant(r.Context(), httpClient, getConfig().RideServiceURL, "Bearer "+token, msg.RideID, msg.GrantID); err != nil {
				_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "active location sharing grant required"), time.Now().Add(time.Second))
				return
			}
		}

		// Broadcast internally and to Redis
		if err := hub.Broadcast(r.Context(), msg); err != nil {
			log.Printf("[WARN] Hub broadcast error: %v", err)
			if platform.Env("TELEMETRY_MODE", "kafka") == "redis" {
				_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseTryAgainLater, "shared location storage unavailable"), time.Now().Add(time.Second))
				return
			}
		}

		// Broker delivery is acknowledged by a bounded worker, independently of
		// live fan-out. Outages retain only the newest state for each rider.
		_ = telemetry.Enqueue(msg)
	}
}
