package main

import (
	"context"
	"crypto/tls"
	_ "embed"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/platform"
)

//go:embed account_erasure_v1.sql
var accountErasureSQL string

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
 CREATE INDEX IF NOT EXISTS messages_room_time ON chat_schema.messages(ride_id,created_at DESC,id DESC);
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS sequence bigserial;
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS sender_name text NOT NULL DEFAULT '';
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}';
 ALTER TABLE chat_schema.messages ADD COLUMN IF NOT EXISTS pinned boolean NOT NULL DEFAULT false;
 CREATE TABLE IF NOT EXISTS chat_schema.reactions (
 message_id text NOT NULL REFERENCES chat_schema.messages(id) ON DELETE CASCADE,
 user_id text NOT NULL, emoji text NOT NULL, PRIMARY KEY(message_id,user_id));
 CREATE UNIQUE INDEX IF NOT EXISTS messages_sequence ON chat_schema.messages(sequence);
 CREATE INDEX IF NOT EXISTS messages_room_sequence ON chat_schema.messages(ride_id,sequence DESC);
 CREATE TABLE IF NOT EXISTS chat_schema.message_recipients (
 message_id text NOT NULL REFERENCES chat_schema.messages(id) ON DELETE CASCADE,
 user_id text NOT NULL, delivered_at timestamptz, read_at timestamptz,
 PRIMARY KEY(message_id,user_id));
 CREATE INDEX IF NOT EXISTS recipients_pending ON chat_schema.message_recipients(user_id,message_id) WHERE delivered_at IS NULL;
 CREATE INDEX IF NOT EXISTS recipients_unread ON chat_schema.message_recipients(user_id,message_id) WHERE read_at IS NULL;
 CREATE TABLE IF NOT EXISTS chat_schema.cleared_chats (
 ride_id text NOT NULL, user_id text NOT NULL, through_sequence bigint NOT NULL DEFAULT 0,
 PRIMARY KEY(ride_id,user_id));
 DO $$ BEGIN
 IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
  PERFORM auth_schema.install_account_guard('chat_schema.messages',ARRAY['sender_id']);
  PERFORM auth_schema.install_account_guard('chat_schema.reactions',ARRAY['user_id']);
  PERFORM auth_schema.install_account_guard('chat_schema.message_recipients',ARRAY['user_id']);
 END IF;
 END $$;`+accountErasureSQL)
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

func databaseReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if chatDB == nil || chatDB.Ping(ctx) != nil {
		http.Error(w, "Database unavailable", 503)
		return
	}
	w.Write([]byte(`{"status":"UP"}`))
}
