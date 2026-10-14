package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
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
	touched  map[string]time.Time
	rooms    map[string]ChatRoom // ride_id -> room
}

var store = &ChatStore{
	messages: make(map[string][]ChatMessage),
	rooms:    make(map[string]ChatRoom),
	touched:  make(map[string]time.Time),
}

func main() {
	if len(os.Getenv("JWT_SECRET")) < 32 {
		log.Fatal("JWT_SECRET must be at least 32 characters")
	}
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
		brokers = "kafka:29092"
	}

	r := kafka.NewReader(kafka.ReaderConfig{
		Brokers:  []string{brokers},
		Topic:    "ride.events",
		GroupID:  "chat-service-group",
		MinBytes: 1, MaxBytes: 64 << 10, MaxWait: 500 * time.Millisecond,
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
				store.pruneLocked(time.Now())
				if len(store.rooms) >= maxChatRooms {
					store.Unlock()
					continue
				}
				store.touched[rideID] = time.Now()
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

const maxChatRooms = 256
const maxChatMessages = 50

func (s *ChatStore) pruneLocked(now time.Time) {
	for id, touched := range s.touched {
		if now.Sub(touched) > 24*time.Hour {
			delete(s.touched, id)
			delete(s.rooms, id)
			delete(s.messages, id)
		}
	}
}

func handleMessages(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	userID := chatIdentity(r)
	if userID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	if r.Method == http.MethodPost {
		var msg ChatMessage
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(msg.RideID) == "" || strings.TrimSpace(msg.Content) == "" || len(msg.Content) > 2048 {
			http.Error(w, "ride_id and content of at most 2048 bytes are required", http.StatusBadRequest)
			return
		}
		if err := requireRideMember(r, userID, msg.RideID); err != nil {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		msg.SenderID = userID
		msg.Timestamp = time.Now().UTC()
		msg.ID = fmt.Sprintf("%s-%d", userID, msg.Timestamp.UnixNano())
		store.Lock()
		store.pruneLocked(msg.Timestamp)
		if _, exists := store.touched[msg.RideID]; !exists && len(store.touched) >= maxChatRooms {
			store.Unlock()
			http.Error(w, "Chat capacity reached; try again later", http.StatusServiceUnavailable)
			return
		}
		msgs := store.messages[msg.RideID]
		if len(msgs) == maxChatMessages {
			copy(msgs, msgs[1:])
			msgs[len(msgs)-1] = msg
		} else {
			msgs = append(msgs, msg)
		}
		store.messages[msg.RideID] = msgs
		store.touched[msg.RideID] = msg.Timestamp
		store.Unlock()
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(msg)
		return
	}
	rideID := r.URL.Query().Get("ride_id")
	if rideID == "" {
		http.Error(w, "ride_id query parameter required", http.StatusBadRequest)
		return
	}
	if err := requireRideMember(r, userID, rideID); err != nil {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	store.Lock()
	store.pruneLocked(time.Now())
	msgs := append([]ChatMessage{}, store.messages[rideID]...)
	store.Unlock()
	json.NewEncoder(w).Encode(map[string]interface{}{"ride_id": rideID, "count": len(msgs), "messages": msgs})
}

func handleRooms(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	userID := chatIdentity(r)
	if userID == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}
	rideID := r.URL.Query().Get("ride_id")
	if rideID == "" {
		rooms, err := memberRooms(r)
		if err != nil {
			http.Error(w, "Room service unavailable", http.StatusServiceUnavailable)
			return
		}
		json.NewEncoder(w).Encode(rooms)
		return
	}
	if err := requireRideMember(r, userID, rideID); err != nil {
		http.Error(w, "Forbidden", http.StatusForbidden)
		return
	}
	store.Lock()
	store.pruneLocked(time.Now())
	room, exists := store.rooms[rideID]
	store.Unlock()
	if !exists {
		http.Error(w, "Room not found", http.StatusNotFound)
		return
	}
	json.NewEncoder(w).Encode(room)
}
