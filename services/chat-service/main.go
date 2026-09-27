package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/segmentio/kafka-go"
)

type ChatMessage struct {
	ID        string    `json:"id"`
	RideID    string    `json:"ride_id"`
	SenderID  string    `json:"sender_id"`
	Content   string    `json:"content"`
	Timestamp time.Time `json:"timestamp"`
}

type ChatRoom struct {
	RideID    string    `json:"ride_id"`
	CreatorID string    `json:"creator_id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"created_at"`
	Status    string    `json:"status"`
}

type ChatStore struct {
	sync.RWMutex
	messages map[string][]ChatMessage // ride_id -> messages
	rooms    map[string]ChatRoom      // ride_id -> room
}

var store = &ChatStore{
	messages: make(map[string][]ChatMessage),
	rooms:    make(map[string]ChatRoom),
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8085"
	}

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "chat-service"})
	})

	http.HandleFunc("/api/v1/chat/messages", handleMessages)
	http.HandleFunc("/api/v1/chat/rooms", handleRooms)

	// Start Kafka consumer in the background
	go startKafkaConsumer()

	log.Printf("Starting Chat Microservice on port %s...", port)
	srv := &http.Server{
		Addr:         ":" + port,
		Handler:      nil,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  120 * time.Second,
	}
	if err := srv.ListenAndServe(); err != nil {
		log.Fatalf("Server failed to start: %v", err)
	}
}

func startKafkaConsumer() {
	brokers := os.Getenv("KAFKA_BROKERS")
	if brokers == "" {
		brokers = "kafka:9092"
	}

	r := kafka.NewReader(kafka.ReaderConfig{
		Brokers: []string{brokers},
		Topic:   "ride.events",
		GroupID: "chat-service-group",
	})

	log.Println("Started Kafka consumer for ride.events topic")

	for {
		m, err := r.ReadMessage(context.Background())
		if err != nil {
			log.Printf("Could not read message: %v", err)
			time.Sleep(5 * time.Second)
			continue
		}

		var event map[string]interface{}
		if err := json.Unmarshal(m.Value, &event); err != nil {
			log.Printf("Failed to unmarshal kafka message: %v", err)
			continue
		}

		eventType, _ := event["eventType"].(string)
		if eventType == "RIDE_CREATED" {
			rideID, _ := event["rideId"].(string)
			creatorID, _ := event["creatorId"].(string)
			title, _ := event["title"].(string)

			if rideID != "" {
				store.Lock()
				store.rooms[rideID] = ChatRoom{
					RideID:    rideID,
					CreatorID: creatorID,
					Title:     title,
					CreatedAt: time.Now(),
					Status:    "ACTIVE",
				}
				store.Unlock()
				log.Printf("Created chat room for ride %s", rideID)
			}
		}
	}
}

func handleMessages(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")

	if r.Method == http.MethodPost {
		var msg ChatMessage
		if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}

		if msg.RideID == "" || msg.SenderID == "" || msg.Content == "" {
			http.Error(w, "ride_id, sender_id, and content are required", http.StatusBadRequest)
			return
		}

		if msg.Timestamp.IsZero() {
			msg.Timestamp = time.Now()
		}

		store.Lock()
		msgs := store.messages[msg.RideID]
		msgs = append(msgs, msg)
		// Ring buffer: keep only the most recent 50 messages per ride room.
		// This prevents the slice from growing without bound in long-running rides.
		// A mobile chat UI never needs more than the last 50 messages in memory.
		const maxMessages = 50
		if len(msgs) > maxMessages {
			msgs = msgs[len(msgs)-maxMessages:]
		}
		store.messages[msg.RideID] = msgs
		store.Unlock()

		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(msg)
		return
	}

	if r.Method == http.MethodGet {
		rideID := r.URL.Query().Get("ride_id")
		if rideID == "" {
			http.Error(w, "ride_id query parameter required", http.StatusBadRequest)
			return
		}

		store.RLock()
		msgs := store.messages[rideID]
		if msgs == nil {
			msgs = make([]ChatMessage, 0)
		}
		store.RUnlock()

		json.NewEncoder(w).Encode(map[string]interface{}{
			"ride_id":  rideID,
			"count":    len(msgs),
			"messages": msgs,
		})
		return
	}

	http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
}

func handleRooms(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method == http.MethodGet {
		rideID := r.URL.Query().Get("ride_id")
		
		store.RLock()
		defer store.RUnlock()

		if rideID != "" {
			room, exists := store.rooms[rideID]
			if !exists {
				http.Error(w, "Room not found", http.StatusNotFound)
				return
			}
			json.NewEncoder(w).Encode(room)
			return
		}

		var allRooms []ChatRoom
		for _, room := range store.rooms {
			allRooms = append(allRooms, room)
		}
		
		if allRooms == nil {
			allRooms = make([]ChatRoom, 0)
		}

		json.NewEncoder(w).Encode(allRooms)
		return
	}

	http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
}
