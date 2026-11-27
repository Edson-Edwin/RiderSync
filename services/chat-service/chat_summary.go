package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os/exec"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

const recentSummaryLimit = 100

// Each worker loads a model and sees exactly one request. A slow client or a
// pathological input must not occupy every worker or queue private snapshots.
var summarySlots = make(chan struct{}, 2)

// Fingerprints expire when this service restarts. They do not encode chat content
// and cannot be reused across riders, rides, scopes or model releases.
var summaryKey = []byte(rand.Text())

func snapshotID(scope, ride, user string, rows []unreadSource) string {
	hash := hmac.New(sha256.New, summaryKey)
	enc := json.NewEncoder(hash)
	_ = enc.Encode([3]string{scope, ride, user})
	_ = enc.Encode(rows)
	return hex.EncodeToString(hash.Sum(nil))
}

type summaryEnvelope struct {
	SnapshotID   string `json:"snapshot_id"`
	Version      int    `json:"version"`
	RideID       string `json:"ride_id"`
	Scope        string `json:"scope"`
	MessageCount int    `json:"message_count"`
}

type summaryResult struct {
	summaryEnvelope
	Verification string            `json:"verification"`
	Highlights   []json.RawMessage `json:"highlights"`
	Tasks        []json.RawMessage `json:"tasks"`
	Sources      []json.RawMessage `json:"sources"`
}

func summarySnapshot(ctx context.Context, scope, ride, user string) ([]unreadSource, error) {
	if scope == "unread" {
		if chatDB != nil {
			return loadUnreadSnapshot(ctx, chatDB, ride, user)
		}
		return store.unreadSnapshot(ride, user)
	}
	if chatDB == nil {
		// The in-memory store retains at most 50 messages per ride.
		page := store.messagePage(ride, user, 0, nil)
		rows := make([]unreadSource, 0, len(page.Messages))
		for _, m := range page.Messages {
			rows = append(rows, unreadSource{m.ID, m.Sequence, m.SenderID, m.SenderName, m.Content, m.Timestamp, m.Metadata.ReplyTo})
		}
		return rows, nil
	}
	// As on the history page, accepted members can see the room's history
	// after their personal clear boundary. Read the latest window atomically.
	cursor, err := chatDB.Query(ctx, `SELECT id,sequence,sender_id,sender_name,content,created_at,COALESCE(metadata->>'reply_to','')
		FROM chat_schema.messages WHERE ride_id=$1 AND sequence>COALESCE((
			SELECT through_sequence FROM chat_schema.cleared_chats WHERE ride_id=$1 AND user_id=$2),0)
		ORDER BY sequence DESC LIMIT $3`, ride, user, recentSummaryLimit)
	if err != nil {
		return nil, err
	}
	rows, err := pgx.CollectRows(cursor, pgx.RowToStructByPos[unreadSource])
	slices.Reverse(rows)
	return rows, err
}

func summarizeSnapshot(ctx context.Context, rows []unreadSource) (summaryResult, error) {
	result := summaryResult{Verification: "PASS", Highlights: []json.RawMessage{}, Tasks: []json.RawMessage{}, Sources: []json.RawMessage{}}
	if len(rows) == 0 {
		return result, nil
	}
	input, err := json.Marshal(rows)
	if err != nil {
		return result, err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "--max-old-space-size=64", "summary/run.mjs")
	cmd.Env = []string{"TZ=UTC"}
	cmd.Stdin = bytes.NewReader(input)
	var output bytes.Buffer
	cmd.Stdout = &output
	if err = cmd.Run(); err != nil {
		return result, err
	}
	err = json.Unmarshal(output.Bytes(), &result)
	return result, err
}

func writeChatSummary(w http.ResponseWriter, r *http.Request, ride, user string) {
	w.Header().Set("Cache-Control", "no-store")
	scope := r.URL.Query().Get("summary")
	if scope != "unread" && scope != "recent" {
		chatError(w, http.StatusBadRequest, "Choose recent or unread messages.")
		return
	}
	rows, err := summarySnapshot(r.Context(), scope, ride, user)
	if errors.Is(err, errSummarySize) {
		chatError(w, http.StatusUnprocessableEntity, "Too many unread messages. Summarize recent messages or open the chat.")
		return
	}
	if err != nil {
		chatError(w, http.StatusServiceUnavailable, "Chat messages are unavailable. Try again.")
		return
	}
	envelope := summaryEnvelope{SnapshotID: snapshotID(scope, ride, user, rows), Version: 1, Scope: scope, RideID: ride, MessageCount: len(rows)}
	if r.URL.Query().Get("known_snapshot") == envelope.SnapshotID {
		chatJSON(w, struct {
			summaryEnvelope
			Unchanged bool `json:"unchanged"`
		}{envelope, true})
		return
	}
	select {
	case summarySlots <- struct{}{}:
		defer func() { <-summarySlots }()
	default:
		w.Header().Set("Retry-After", "2")
		chatError(w, http.StatusTooManyRequests, "Chat summaries are busy. Try again shortly.")
		return
	}
	result, err := summarizeSnapshot(r.Context(), rows)
	if err != nil {
		chatError(w, http.StatusServiceUnavailable, "Chat summary unavailable. Try again.")
		return
	}
	// Revocation or clearing the chat while the model runs invalidates the result.
	if _, ok := chatMember(w, r, ride); !ok {
		return
	}
	current, err := summarySnapshot(r.Context(), scope, ride, user)
	if err != nil && !errors.Is(err, errSummarySize) {
		chatError(w, http.StatusServiceUnavailable, "Chat messages are unavailable. Try again.")
		return
	}
	if err != nil || !slices.Equal(rows, current) {
		chatError(w, http.StatusConflict, "The conversation changed. Refresh the summary.")
		return
	}
	result.summaryEnvelope = envelope
	chatJSON(w, result)
}
