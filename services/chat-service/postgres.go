package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/platform"
)

var chatDB *pgxpool.Pool

// Driver errors can contain connection strings, credentials, and SQL details.
// Only log a fixed diagnostic selected from the error type or SQLSTATE.
func chatDBStartupError(stage string, err error) error {
	reason := "database operation failed; check database availability and server logs"
	var pgErr *pgconn.PgError
	var tlsErr *tls.CertificateVerificationError
	var dnsErr *net.DNSError
	var netErr *net.OpError
	var parseErr *pgconn.ParseConfigError
	switch {
	case errors.Is(err, fs.ErrNotExist):
		reason = "TLS file missing; attach postgres-ca.pem to this service and check DB_URL sslrootcert"
	case errors.Is(err, fs.ErrPermission):
		reason = "TLS file unreadable; check secret file permissions"
	case errors.As(err, &pgErr):
		switch pgErr.Code {
		case "28P01", "28000":
			reason = "PostgreSQL authentication rejected; check DB_URL username and password"
		case "3D000":
			reason = "database does not exist; check DB_URL database name"
		case "42501":
			reason = "database permission denied; chat needs access to create/use chat_schema and its tables"
		case "53300":
			reason = "PostgreSQL connection limit reached"
		default:
			reason = "PostgreSQL rejected the operation; inspect database server logs"
		}
	case errors.Is(err, context.DeadlineExceeded):
		reason = "database operation timed out; check connectivity and migration lock contention"
	case errors.As(err, &tlsErr):
		reason = "TLS certificate verification failed; check PostgreSQL CA and hostname"
	case errors.As(err, &dnsErr):
		reason = "database hostname lookup failed; check DB_URL hostname"
	case errors.As(err, &parseErr):
		reason = "invalid DB_URL or TLS configuration; check URI encoding and CA certificate contents"
	case errors.As(err, &netErr):
		reason = "database network connection failed; check host, port and network access rules"
	}
	return fmt.Errorf("%s: %s", stage, reason)
}

func openChatDB(ctx context.Context, uri string) (*pgxpool.Pool, error) {
	if platform.Hosted() {
		parsed, err := url.Parse(uri)
		if err != nil || parsed.Query().Get("sslmode") != "verify-full" {
			return nil, fmt.Errorf("hosted chat database requires sslmode=verify-full")
		}
	}
	cfg, err := pgxpool.ParseConfig(uri)
	if err != nil {
		return nil, chatDBStartupError("parse configuration", err)
	}
	cfg.MaxConns = 2
	cfg.MinConns = 0
	cfg.MaxConnIdleTime = 5 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, chatDBStartupError("create connection pool", err)
	}
	if platform.Hosted() && cfg.ConnConfig.TLSConfig == nil {
		pool.Close()
		return nil, fmt.Errorf("hosted chat database requires TLS")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		pool.Close()
		return nil, chatDBStartupError("connect and begin transaction", err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(88426301)"); err != nil {
		_ = tx.Rollback(ctx)
		pool.Close()
		return nil, chatDBStartupError("acquire schema migration lock", err)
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
		return nil, chatDBStartupError("initialize chat schema", err)
	}
	if err = tx.Commit(ctx); err != nil {
		pool.Close()
		return nil, chatDBStartupError("commit schema initialization", err)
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
