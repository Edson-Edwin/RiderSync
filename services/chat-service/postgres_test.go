package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"
)

func TestChatPersistenceIntegration(t *testing.T) {
	uri := os.Getenv("CHAT_TEST_DB_URL")
	if uri == "" {
		t.Skip("set CHAT_TEST_DB_URL to an isolated PostgreSQL database")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool, err := openChatDB(ctx, uri)
	if err != nil {
		t.Fatal(err)
	}
	ride := fmt.Sprintf("test-%d", time.Now().UnixNano())
	defer func() {
		pool.Exec(context.Background(), "DELETE FROM chat_schema.messages WHERE ride_id=$1", ride)
		pool.Close()
	}()
	msg := ChatMessage{ID: ride + "-first", RideID: ride, SenderID: "one", Content: "persist across restart", Timestamp: time.Now().UTC()}
	first, err := persistMessage(ctx, pool, msg, "retry-key")
	if err != nil {
		t.Fatal(err)
	}
	msg.ID = ride + "-second"
	second, err := persistMessage(ctx, pool, msg, "retry-key")
	if err != nil || first.ID != second.ID {
		t.Fatalf("duplicate delivery: %v", err)
	}
	msg.Content = "different"
	if _, err := persistMessage(ctx, pool, msg, "retry-key"); !errors.Is(err, errIdempotencyConflict) {
		t.Fatalf("conflicting retry accepted: %v", err)
	}
	pool.Close()
	pool, err = openChatDB(ctx, uri)
	if err != nil {
		t.Fatal(err)
	}
	messages, err := loadMessages(ctx, pool, ride, nil)
	if err != nil || len(messages) != 1 || messages[0].Content != first.Content {
		t.Fatalf("restart lost messages: %v %v", messages, err)
	}
}

func TestHostedChatRequiresVerifiedTLSBeforeConnecting(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	for _, uri := range []string{"postgres://user:pass@localhost/db?sslmode=disable", "postgres://user:pass@localhost/db?sslmode=require", "postgres://user:pass@localhost/db?sslmode=prefer"} {
		if pool, err := openChatDB(context.Background(), uri); err == nil || pool != nil {
			t.Fatal("hosted unverified database URL accepted")
		}
	}
}
