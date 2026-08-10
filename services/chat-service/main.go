package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"
	"time"
)

type ChatMessage struct {
	ID        string    `json:"id"`
	RideID    string    `json:"ride_id"`
	SenderID  string    `json:"sender_id"`
	Content   string    `json:"content"`
	Timestamp time.Time `json:"timestamp"`
}

type ChatStore struct {
	sync.RWMutex
	messages map[string][]ChatMessage // ride_id -> messages
}

var store = &ChatStore{
	messages: make(map[string][]ChatMessage),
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

	log.Printf("Starting Chat Microservice on port %s...", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		log.Fatalf("Server failed to start: %v", err)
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
		store.messages[msg.RideID] = append(store.messages[msg.RideID], msg)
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
