package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/gorilla/websocket"
	"github.com/ridersync/websocket-service/proto"
	"github.com/segmentio/kafka-go"
	pb "google.golang.org/protobuf/proto"
)

var (
	upgrader = websocket.Upgrader{
		CheckOrigin: func(r *http.Request) bool {
			origin := r.Header.Get("Origin")
			if origin == "" {
				return true
			} // Allow non-browser clients (like mobile app)
			allowedOrigin := os.Getenv("ALLOWED_ORIGIN")
			if allowedOrigin == "" {
				allowedOrigin = "https://ridersync.edsonedwinninan.online"
			}
			return origin == allowedOrigin || origin == "http://localhost:3000" || origin == "http://localhost:3001"
		},
	}
)

func makeTelemetryWriter() *kafka.Writer {
	broker := os.Getenv("KAFKA_BROKER")
	if broker == "" {
		broker = "localhost:9092"
	}
	return &kafka.Writer{
		Addr: kafka.TCP(broker), Topic: "ride-telemetry", Balancer: &kafka.Hash{},
		RequiredAcks: kafka.RequireAll, Async: false,
		// Retry in our bounded latest-state queue. A single broker attempt must
		// finish before the outer send deadline; otherwise timed-out internal
		// batches could accumulate behind the application's bounded queue.
		MaxAttempts: 1, ReadTimeout: time.Second, WriteTimeout: time.Second,
		BatchSize: 64, BatchBytes: 32 << 10, BatchTimeout: 5 * time.Millisecond,
		Transport: &kafka.Transport{DialTimeout: time.Second, IdleTimeout: 30 * time.Second},
	}
}

var telemetry = newTelemetryPublisher(makeTelemetryWriter(), 1024)

func websocketReadDeadline(expires time.Time) time.Time {
	deadline := time.Now().Add(90 * time.Second)
	if expires.Before(deadline) {
		return expires
	}
	return deadline
}

func handleWebSocketIngest(w http.ResponseWriter, r *http.Request) {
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
			_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "accepted ride membership required"), time.Now().Add(time.Second))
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

		// Broadcast internally and to Redis
		if err := hub.Broadcast(r.Context(), msg); err != nil {
			log.Printf("[WARN] Hub broadcast error: %v", err)
		}

		// Broker delivery is acknowledged by a bounded worker, independently of
		// live fan-out. Outages retain only the newest state for each rider.
		_ = telemetry.Enqueue(msg)
	}
}
