package main

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"time"
)

// Snapshot mode on the existing history read. A recipient row is required even
// for old messages with zero read ticks. Delivery does not imply read.
const maxSummaryMessages = 256

var errSummarySize = errors.New("unread snapshot too large")

type unreadSource struct {
	ID         string    `json:"id"`
	Sequence   int64     `json:"sequence,string"`
	Sender     string    `json:"sender"`
	SenderName string    `json:"sender_name"`
	Text       string    `json:"text"`
	Timestamp  time.Time `json:"timestamp"`
	ReplyTo    string    `json:"reply_to,omitempty"`
}

func (s *ChatStore) unreadSnapshot(ride, user string) ([]unreadSource, error) {
	s.Lock()
	defer s.Unlock()
	s.initLocked()
	s.pruneLocked(time.Now())
	rows := []unreadSource{}
	for _, m := range s.messages[ride] {
		receipt := s.receipts[m.ID][user]
		if m.Sequence <= s.cleared[ride][user] || receipt == nil || receipt.read {
			continue
		}
		if len(rows) == maxSummaryMessages {
			return nil, errSummarySize
		}
		rows = append(rows, unreadSource{m.ID, m.Sequence, m.SenderID, m.SenderName, m.Content, m.Timestamp, m.Metadata.ReplyTo})
	}
	return rows, nil
}
func loadUnreadSnapshot(ctx context.Context, pool *pgxpool.Pool, ride, user string) ([]unreadSource, error) {
	// One statement sees one MVCC snapshot, including recipients and clear boundary.
	cursor, err := pool.Query(ctx, `SELECT m.id,m.sequence,m.sender_id,m.sender_name,m.content,m.created_at,COALESCE(m.metadata->>'reply_to','')
 FROM chat_schema.messages m JOIN chat_schema.message_recipients r ON r.message_id=m.id
 LEFT JOIN chat_schema.cleared_chats c ON c.ride_id=m.ride_id AND c.user_id=$2
 WHERE m.ride_id=$1 AND r.user_id=$2 AND r.read_at IS NULL AND m.sequence>COALESCE(c.through_sequence,0)
 ORDER BY m.sequence LIMIT $3`, ride, user, maxSummaryMessages+1)
	if err != nil {
		return nil, err
	}
	defer cursor.Close()
	rows := []unreadSource{}
	for cursor.Next() {
		if len(rows) == maxSummaryMessages {
			return nil, errSummarySize
		}
		var row unreadSource
		if err = cursor.Scan(&row.ID, &row.Sequence, &row.Sender, &row.SenderName, &row.Text, &row.Timestamp, &row.ReplyTo); err != nil {
			return nil, err
		}
		rows = append(rows, row)
	}
	return rows, cursor.Err()
}
func writeUnreadSnapshot(w http.ResponseWriter, r *http.Request, ride, user string) {
	w.Header().Set("Cache-Control", "no-store")
	var rows []unreadSource
	var err error
	if chatDB == nil {
		rows, err = store.unreadSnapshot(ride, user)
	} else {
		rows, err = loadUnreadSnapshot(r.Context(), chatDB, ride, user)
	}
	if errors.Is(err, errSummarySize) {
		chatError(w, 422, "Too many unread messages for one summary. Open the chat to review them.")
		return
	}
	if err != nil {
		chatError(w, 503, "Unread snapshot unavailable")
		return
	}
	chatJSON(w, map[string]any{"version": 1, "scope": "unread_snapshot", "ride_id": ride, "messages": rows})
}
