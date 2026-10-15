package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"crypto/rand"
	"errors"
	"github.com/ridersync/platform"
	"os/signal"
	"syscall"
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
	if err := platform.ValidateWeb(); err != nil {
		log.Fatal(err)
	}
	if len(os.Getenv("JWT_SECRET")) < 32 {
		log.Fatal("JWT_SECRET must be at least 32 characters")
	}
	rootCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if uri := os.Getenv("DB_URL"); uri != "" {
		ctx, cancel := context.WithTimeout(rootCtx, 60*time.Second)
		var err error
		chatDB, err = openChatDB(ctx, uri)
		cancel()
		if err != nil {
			log.Fatalf("Chat database initialization failed: %v", err)
		}
		defer chatDB.Close()
	} else if platform.Hosted() {
		log.Fatal("DB_URL is required; hosted chat cannot use memory storage")
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8085"
	}

	http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "UP", "service": "chat-service"})
	})

	http.HandleFunc("/health/ready", databaseReady)
	http.HandleFunc("/api/v1/chat/messages", handleMessages)
	http.HandleFunc("/api/v1/chat/rooms", handleRooms)

	// Room membership and metadata are read from the ride service on demand.

	log.Printf("Starting Chat Microservice on port %s...", port)
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           platform.CORS(http.DefaultServeMux),
		ReadHeaderTimeout: 5 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return rootCtx },
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		<-rootCtx.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}()
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	stop()
	<-shutdownDone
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
			http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
			return
		}
		msg.SenderID = userID
		msg.Timestamp = time.Now().UTC()
		msg.ID = fmt.Sprintf("%x", randomMessageID())
		if chatDB != nil {
			key := r.Header.Get("Idempotency-Key")
			if len(key) > 128 {
				http.Error(w, "Idempotency key too long", 400)
				return
			}
			saved, err := persistMessage(r.Context(), chatDB, msg, key)
			if errors.Is(err, errIdempotencyConflict) {
				http.Error(w, err.Error(), 409)
				return
			}
			if err != nil {
				http.Error(w, "Chat storage unavailable", 503)
				return
			}
			w.WriteHeader(http.StatusCreated)
			json.NewEncoder(w).Encode(saved)
			return
		}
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
		http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
		return
	}
	if chatDB != nil {
		var before *time.Time
		if raw := r.URL.Query().Get("before"); raw != "" {
			value, err := time.Parse(time.RFC3339Nano, raw)
			if err != nil {
				http.Error(w, "Invalid before timestamp", 400)
				return
			}
			before = &value
		}
		messages, err := loadMessages(r.Context(), chatDB, rideID, before)
		if err != nil {
			http.Error(w, "Chat storage unavailable", 503)
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{"ride_id": rideID, "count": len(messages), "messages": messages})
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
		http.Error(w, http.StatusText(membershipStatus(err)), membershipStatus(err))
		return
	}
	room, err := fetchRoom(r, rideID)
	if err != nil {
		http.Error(w, "Room service unavailable", 503)
		return
	}
	json.NewEncoder(w).Encode(room)
}

func randomMessageID() []byte {
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		panic(err)
	}
	return id
}
