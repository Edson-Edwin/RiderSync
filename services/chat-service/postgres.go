package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/platform"
)

var chatDB *pgxpool.Pool

func openChatDB(ctx context.Context, uri string) (*pgxpool.Pool, error) {
	if platform.Hosted() {
		parsed, err := url.Parse(uri)
		if err != nil || parsed.Query().Get("sslmode") != "verify-full" {
			return nil, fmt.Errorf("hosted chat database requires sslmode=verify-full")
		}
	}
	cfg, err := pgxpool.ParseConfig(uri)
	if err != nil {
		return nil, fmt.Errorf("invalid chat database configuration")
	}
	cfg.MaxConns = 2
	cfg.MinConns = 0
	cfg.MaxConnIdleTime = 5 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if platform.Hosted() && cfg.ConnConfig.TLSConfig == nil {
		pool.Close()
		return nil, fmt.Errorf("hosted chat database requires TLS")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		pool.Close()
		return nil, err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(88426301)"); err != nil {
		_ = tx.Rollback(ctx)
		pool.Close()
		return nil, err
	}
	// Fully qualified tables avoid dependence on the connection's search_path.
	_, err = tx.Exec(ctx, `CREATE SCHEMA IF NOT EXISTS chat_schema;
 CREATE TABLE IF NOT EXISTS chat_schema.messages (
 id text PRIMARY KEY, ride_id text NOT NULL, sender_id text NOT NULL,
 content text NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 2048),
 created_at timestamptz NOT NULL, idempotency_key text,
 UNIQUE(sender_id, ride_id, idempotency_key));
 CREATE INDEX IF NOT EXISTS messages_room_time ON chat_schema.messages(ride_id,created_at DESC,id DESC);`)
	if err != nil {
		_ = tx.Rollback(ctx)
		pool.Close()
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}

func persistMessage(ctx context.Context, pool *pgxpool.Pool, msg ChatMessage, key string) (ChatMessage, error) {
	var saved ChatMessage
	var optionalKey any
	if key != "" {
		optionalKey = key
	}
	err := pool.QueryRow(ctx, `INSERT INTO chat_schema.messages (id,ride_id,sender_id,content,created_at,idempotency_key)
 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (sender_id,ride_id,idempotency_key)
 DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key
 RETURNING id,ride_id,sender_id,content,created_at`, msg.ID, msg.RideID, msg.SenderID, msg.Content, msg.Timestamp, optionalKey).
		Scan(&saved.ID, &saved.RideID, &saved.SenderID, &saved.Content, &saved.Timestamp)
	if err == nil && saved.Content != msg.Content {
		return ChatMessage{}, errIdempotencyConflict
	}
	return saved, err
}

var errIdempotencyConflict = errors.New("idempotency key already used for different content")

func loadMessages(ctx context.Context, pool *pgxpool.Pool, ride string, before *time.Time) ([]ChatMessage, error) {
	rows, err := pool.Query(ctx, `SELECT id,ride_id,sender_id,content,created_at FROM (
 SELECT id,ride_id,sender_id,content,created_at FROM chat_schema.messages
 WHERE ride_id=$1 AND ($2::timestamptz IS NULL OR created_at<$2) ORDER BY created_at DESC,id DESC LIMIT 50
 ) recent ORDER BY created_at,id`, ride, before)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	messages, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (ChatMessage, error) {
		var m ChatMessage
		err := row.Scan(&m.ID, &m.RideID, &m.SenderID, &m.Content, &m.Timestamp)
		return m, err
	})
	if messages == nil {
		messages = []ChatMessage{}
	}
	return messages, err
}
func databaseReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if chatDB == nil || chatDB.Ping(ctx) != nil {
		http.Error(w, "Database unavailable", 503)
		return
	}
	w.Write([]byte(`{"status":"UP"}`))
}
