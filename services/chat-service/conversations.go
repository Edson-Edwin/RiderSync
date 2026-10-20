package main

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Conversation struct {
	ChatRoom
	LastMessage *ChatMessage `json:"last_message"`
	UnreadCount int          `json:"unread_count"`
}

// Membership comes from the authenticated ride service, never from client room IDs.
func handleConversations(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet {
		chatError(w, 405, "Method not allowed")
		return
	}
	user := chatIdentity(r)
	if user == "" {
		chatError(w, 401, "Sign in to see your messages")
		return
	}
	page := 0
	if raw := r.URL.Query().Get("page"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 || value > 100000 {
			chatError(w, 400, "Invalid conversation page")
			return
		}
		page = value
	}
	rooms, err := memberRooms(r)
	if err != nil {
		chatError(w, 503, "Ride groups are unavailable. Please retry.")
		return
	}
	conversations := make([]Conversation, len(rooms))
	for i, room := range rooms {
		conversations[i].ChatRoom = room
	}
	if chatDB != nil {
		err = loadConversations(r.Context(), chatDB, user, conversations)
	} else {
		store.conversations(user, conversations)
	}
	if err != nil {
		chatError(w, 503, "Messages are unavailable. Please retry.")
		return
	}
	// A full membership page may have a successor; an empty next page ends paging.
	chatJSON(w, map[string]any{"version": 1, "conversations": conversations, "has_more": len(rooms) == 50, "page": page})
}

func (s *ChatStore) conversations(user string, conversations []Conversation) {
	s.Lock()
	defer s.Unlock()
	s.initLocked()
	s.pruneLocked(time.Now())
	for i := range conversations {
		conversation := &conversations[i]
		for _, message := range s.messages[conversation.RideID] {
			if message.Sequence <= s.cleared[conversation.RideID][user] {
				continue
			}
			if conversation.LastMessage == nil || message.Sequence > conversation.LastMessage.Sequence {
				copy := ChatMessage{ID: message.ID, RideID: message.RideID, SenderID: message.SenderID, SenderName: message.SenderName, Content: message.Content, Timestamp: message.Timestamp, Sequence: message.Sequence}
				conversation.LastMessage = &copy
			}
			if receipt := s.receipts[message.ID][user]; receipt != nil && !receipt.read {
				conversation.UnreadCount++
			}
		}
	}
}

// One query for the entire bounded membership page. Preview reads never acknowledge receipts.
func loadConversations(ctx context.Context, pool *pgxpool.Pool, user string, conversations []Conversation) error {
	if len(conversations) == 0 {
		return nil
	}
	ids := make([]string, len(conversations))
	byID := make(map[string]int, len(conversations))
	for i, c := range conversations {
		ids[i] = c.RideID
		byID[c.RideID] = i
	}
	rows, err := pool.Query(ctx, `WITH unread AS (
 SELECT m.ride_id,count(*)::int AS count FROM chat_schema.message_recipients r
 JOIN chat_schema.messages m ON m.id=r.message_id
 LEFT JOIN chat_schema.cleared_chats c ON c.ride_id=m.ride_id AND c.user_id=$2
 WHERE r.user_id=$2 AND r.read_at IS NULL AND m.ride_id=ANY($1::text[])
 AND m.sequence>COALESCE(c.through_sequence,0) GROUP BY m.ride_id
 ) SELECT v.ride_id,COALESCE(m.id,''),COALESCE(m.sender_id,''),COALESCE(m.sender_name,''),
 COALESCE(m.content,''),COALESCE(m.created_at,to_timestamp(0)),COALESCE(m.sequence,0),COALESCE(u.count,0)
 FROM unnest($1::text[]) AS v(ride_id)
 LEFT JOIN chat_schema.cleared_chats c ON c.ride_id=v.ride_id AND c.user_id=$2
 LEFT JOIN LATERAL (SELECT id,sender_id,sender_name,content,created_at,sequence FROM chat_schema.messages
 WHERE ride_id=v.ride_id AND sequence>COALESCE(c.through_sequence,0) ORDER BY sequence DESC LIMIT 1) m ON true
 LEFT JOIN unread u ON u.ride_id=v.ride_id`, ids, user)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var message ChatMessage
		var unread int
		if err = rows.Scan(&message.RideID, &message.ID, &message.SenderID, &message.SenderName, &message.Content, &message.Timestamp, &message.Sequence, &unread); err != nil {
			return err
		}
		i := byID[message.RideID]
		conversations[i].UnreadCount = unread
		if message.ID != "" {
			conversations[i].LastMessage = &message
		}
	}
	return rows.Err()
}
