package main

import (
	"context"
	"encoding/json"
	"github.com/ridersync/platform/identity"
	"log"
	"net"
	"net/http"
	"os"
	"sync"
	"time"

	"crypto/rand"
	"errors"
	"github.com/ridersync/platform"
	"os/signal"
	"syscall"
)

type ChatMessage struct {
	Metadata       MessageMetadata     `json:"metadata"`
	Reactions      map[string][]string `json:"reactions,omitempty"`
	Pinned         bool                `json:"pinned"`
	ID             string              `json:"id"`
	ClientID       string              `json:"client_id,omitempty"`
	RideID         string              `json:"ride_id"`
	SenderID       string              `json:"sender_id"`
	SenderName     string              `json:"sender_name"`
	Content        string              `json:"content"`
	Timestamp      time.Time           `json:"timestamp"`
	Sequence       int64               `json:"sequence,string"`
	RecipientCount int                 `json:"recipient_count"`
	DeliveredCount int                 `json:"delivered_count"`
	ReadCount      int                 `json:"read_count"`
	DeliveredToMe  bool                `json:"delivered_to_me"`
	ReadByMe       bool                `json:"read_by_me"`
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
	messages    map[string][]ChatMessage // ride_id -> messages
	touched     map[string]time.Time
	rooms       map[string]ChatRoom // ride_id -> room
	sequence    int64
	receipts    map[string]map[string]*memoryReceipt
	cleared     map[string]map[string]int64
	idempotency map[string]ChatMessage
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
	if err := identity.CheckConfig(os.Getenv("JWT_SECRET")); err != nil {
		log.Fatal(err)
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
		go listenChatUpdates(rootCtx, chatDB.Config().ConnConfig.Copy())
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
	http.HandleFunc("/api/v1/chat/receipts", handleReceipts)
	http.HandleFunc("/api/v1/chat/clear", handleClearChat)
	http.HandleFunc("/api/v1/chat/events", handleChatEvents)
	http.HandleFunc("/api/v1/chat/inbox", handleInbox)
	http.HandleFunc("/api/v1/chat/conversations", handleConversations)
	http.HandleFunc("/api/v1/chat/actions", handleChatAction)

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
			for _, msg := range s.messages[id] {
				delete(s.receipts, msg.ID)
			}
			delete(s.cleared, id)
			for key, msg := range s.idempotency {
				if msg.RideID == id {
					delete(s.idempotency, key)
				}
			}
			delete(s.messages, id)
		}
	}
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
