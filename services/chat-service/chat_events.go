package main

import (
	"context"
	"github.com/jackc/pgx/v5"
	"net/http"
	"sync"
	"time"
)

// Notifications carry no message content. Durable messages and receipts always
// come from membership-checked HTTP reads. Slow clients coalesce notifications.
type chatEventHub struct {
	sync.Mutex
	rooms   map[string]map[chan struct{}]struct{}
	clients int
}

var chatEvents = &chatEventHub{rooms: map[string]map[chan struct{}]struct{}{}}

func (h *chatEventHub) subscribe(ride string) (chan struct{}, func(), bool) {
	h.Lock()
	defer h.Unlock()
	if h.clients >= 1024 {
		return nil, nil, false
	}
	if h.rooms[ride] == nil {
		h.rooms[ride] = map[chan struct{}]struct{}{}
	}
	ch := make(chan struct{}, 1)
	h.rooms[ride][ch] = struct{}{}
	h.clients++
	var once sync.Once
	return ch, func() {
		once.Do(func() {
			h.Lock()
			defer h.Unlock()
			delete(h.rooms[ride], ch)
			h.clients--
			if len(h.rooms[ride]) == 0 {
				delete(h.rooms, ride)
			}
		})
	}, true
}
func (h *chatEventHub) publish(ride string) {
	h.Lock()
	defer h.Unlock()
	for ch := range h.rooms[ride] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
func listenChatUpdates(ctx context.Context, config *pgx.ConnConfig) {
	delay := time.Second
	for ctx.Err() == nil {
		connectCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		conn, err := pgx.ConnectConfig(connectCtx, config)
		cancel()
		if err == nil {
			_, err = conn.Exec(ctx, "LISTEN ridersync_chat_updates")
		}
		if err == nil {
			delay = time.Second
			for ctx.Err() == nil {
				notification, readErr := conn.WaitForNotification(ctx)
				if readErr != nil {
					break
				}
				if len(notification.Payload) <= 128 {
					chatEvents.publish(notification.Payload)
				}
			}
		}
		if conn != nil {
			closeCtx, closeCancel := context.WithTimeout(context.Background(), time.Second)
			conn.Close(closeCtx)
			closeCancel()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		if delay < 15*time.Second {
			delay *= 2
		}
	}
}
func handleChatEvents(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		chatError(w, 405, "Method not allowed")
		return
	}
	ride := r.URL.Query().Get("ride_id")
	user, ok := chatMember(w, r, ride)
	if !ok {
		return
	}
	events, unsubscribe, ok := chatEvents.subscribe(ride)
	if !ok {
		chatError(w, 503, "Chat stream capacity reached. Retrying with polling.")
		return
	}
	defer unsubscribe()
	flusher, ok := w.(http.Flusher)
	if !ok {
		chatError(w, 503, "Streaming unavailable")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	send := func(value string) bool {
		_ = controller.SetWriteDeadline(time.Now().Add(20 * time.Second))
		if _, err := w.Write([]byte(value)); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}
	if !send("event: ready\ndata: {}\n\n") {
		return
	}
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-events:
			if err := requireRideMember(r, user, ride); err != nil {
				return
			}
			if !send("event: update\ndata: {}\n\n") {
				return
			}
		case <-ticker.C:
			// A revoked membership cannot keep a long-lived stream open indefinitely.
			if err := requireRideMember(r, user, ride); err != nil {
				return
			}
			if !send(": heartbeat\n\n") {
				return
			}
		}
	}
}
