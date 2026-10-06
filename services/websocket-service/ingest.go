package main

import (
	"context"
	"encoding/json"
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
			if origin == "" { return true } // Allow non-browser clients (like mobile app)
			allowedOrigin := os.Getenv("ALLOWED_ORIGIN")
			if allowedOrigin == "" { allowedOrigin = "https://ridersync.edsonedwinminion.online" }
			return origin == allowedOrigin || origin == "http://localhost:3000" || origin == "http://localhost:3001"
		},
	}
	kafkaWriter *kafka.Writer
)

func init() {
	broker := os.Getenv("KAFKA_BROKER")
	if broker == "" {
		broker = "localhost:9092" // fallback for local tests
	}
	kafkaWriter = &kafka.Writer{
		Addr:     kafka.TCP(broker),
		Topic:    "ride-telemetry",
		Balancer: &kafka.Hash{},
		Async:    true, // Extremely important for latency: non-blocking fire-and-forget
		BatchTimeout: 10 * time.Millisecond,
	}
}

func handleWebSocketIngest(w http.ResponseWriter, r *http.Request) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("Failed to upgrade to websocket: %v", err)
		return
	}
	defer conn.Close()

	token := extractBearerToken(r)
	if token == "" {
		token = r.URL.Query().Get("token")
	}

	claims, err := parseAuthToken(token)
	if err != nil {
		conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "Unauthorized"))
		return
	}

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

		var loc proto.LocationUpdate
		if err := pb.Unmarshal(p, &loc); err != nil {
			log.Printf("Failed to unmarshal protobuf: %v", err)
			continue
		}
		
		if loc.UserId != claims.UserID {
			log.Printf("User %s attempted to spoof location for %s", claims.UserID, loc.UserId)
			continue
		}

		if err := verifyRideMembership(withBearerToken(r.Context(), token), claims.UserID, loc.RideId); err != nil {
			log.Printf("Membership verification failed for user %s, ride %s: %v", claims.UserID, loc.RideId, err)
			continue
		}

		msg := LocationBroadcast{
			UserID:    loc.UserId,
			RideID:    loc.RideId,
			Latitude:  loc.Latitude,
			Longitude: loc.Longitude,
			Timestamp: time.UnixMilli(loc.Timestamp),
		}

		if err := validateLocationBroadcast(msg, claims.UserID); err != nil {
			continue
		}

		// Broadcast internally and to Redis
		if err := hub.Broadcast(r.Context(), msg); err != nil {
			log.Printf("[WARN] Hub broadcast error: %v", err)
		}

		// ASYNC KAFKA FORWARDING (Layer 3)
		// Instead of HTTP POST, we write to Kafka and instantly return to reading the WebSocket.
		payload, _ := json.Marshal(msg)
		err = kafkaWriter.WriteMessages(context.Background(),
			kafka.Message{
				Key:   []byte(msg.RideID), // Partition by Ride ID
				Value: payload,
			},
		)
		if err != nil {
			log.Printf("[WARN] Failed to write to Kafka: %v", err)
		}
	}
}
