package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"sync"
	"time"
)

type LocationBroadcast struct {
	RideID    string    `json:"ride_id"`
	UserID    string    `json:"user_id"`
	Latitude  float64   `json:"latitude"`
	Longitude float64   `json:"longitude"`
	SpeedKmh  float64   `json:"speed_kmh"`
	Heading   float64   `json:"heading"`
	Timestamp time.Time `json:"timestamp"`
}

type Hub struct {
	sync.RWMutex
	rooms map[string]map[chan LocationBroadcast]bool
}

var hub = &Hub{
	rooms: make(map[string]map[chan LocationBroadcast]bool),
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8084"
	}

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "websocket-service"})
	})

	http.HandleFunc("/api/v1/ws/broadcast", handleBroadcastIngest)
	http.HandleFunc("/ws/tracking", handleSSETrackingStream)

	log.Printf("Starting WebSocket/SSE Live Tracking Microservice on port %s...", port)
	if err := http.ListenAndServe(":"+port, nil); err != nil {
		log.Fatalf("Server failed to start: %v", err)
	}
}

func handleBroadcastIngest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var msg LocationBroadcast
	if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
		http.Error(w, "Invalid JSON body", http.StatusBadRequest)
		return
	}

	hub.RLock()
	clients, ok := hub.rooms[msg.RideID]
	if ok {
		for clientChan := range clients {
			select {
			case clientChan <- msg:
			default:
			}
		}
	}
	hub.RUnlock()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"status": "broadcasted", "ride_id": msg.RideID})
}

func handleSSETrackingStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "Streaming unsupported!", http.StatusInternalServerError)
		return
	}

	rideID := r.URL.Query().Get("ride_id")
	if rideID == "" {
		http.Error(w, "ride_id query parameter is required", http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("Access-Control-Allow-Origin", "*")

	clientChan := make(chan LocationBroadcast, 100)

	hub.Lock()
	if _, exists := hub.rooms[rideID]; !exists {
		hub.rooms[rideID] = make(map[chan LocationBroadcast]bool)
	}
	hub.rooms[rideID][clientChan] = true
	hub.Unlock()

	defer func() {
		hub.Lock()
		if clients, exists := hub.rooms[rideID]; exists {
			delete(clients, clientChan)
			if len(clients) == 0 {
				delete(hub.rooms, rideID)
			}
		}
		hub.Unlock()
		close(clientChan)
	}()

	notify := r.Context().Done()

	for {
		select {
		case <-notify:
			return
		case msg := <-clientChan:
			data, _ := json.Marshal(msg)
			w.Write([]byte("data: " + string(data) + "\n\n"))
			flusher.Flush()
		}
	}
}
