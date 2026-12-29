package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	postgrescontainer "github.com/testcontainers/testcontainers-go/modules/postgres"
)

func TestChatPersistenceIntegration(t *testing.T) {
	uri := chatTestDatabase(t)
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
	first, err := persistMessage(ctx, pool, msg, "retry-key", []chatRecipient{{ID: "two"}})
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
	if updated, err := recordReceipts(ctx, pool, ride, "two", []string{first.ID}, "read"); err != nil || updated != 1 {
		t.Fatalf("could not persist read receipt: %d %v", updated, err)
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
	statuses, err := loadReceiptStatus(ctx, pool, ride, "one", []string{first.ID})
	if err != nil || len(statuses) != 1 || statuses[0].Read != 1 || statuses[0].Delivered != 1 {
		t.Fatalf("restart lost receipt state: %+v %v", statuses, err)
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

func TestChatStartupReportsMissingCAWithoutCredentials(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	uri := "postgres://user:never-log-this@localhost/db?sslmode=verify-full&sslrootcert=" + filepath.Join(t.TempDir(), "missing.pem")
	pool, err := openChatDB(context.Background(), uri)
	if pool != nil || err == nil {
		t.Fatal("expected missing CA failure before connecting")
	}
	if !strings.Contains(err.Error(), "TLS file missing") || strings.Contains(err.Error(), "never-log-this") {
		t.Fatalf("unsafe or unhelpful diagnostic: %v", err)
	}
}

func TestChatStartupDiagnosticsExcludeRawErrors(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
		want string
	}{
		{"authentication", &pgconn.PgError{Code: "28P01", Message: "never-log-this"}, "authentication rejected"},
		{"permissions", &pgconn.PgError{Code: "42501", Detail: "never-log-this"}, "permission denied"},
		{"database", &pgconn.PgError{Code: "3D000"}, "database does not exist"},
		{"connections", &pgconn.PgError{Code: "53300"}, "connection limit reached"},
		{"timeout", fmt.Errorf("never-log-this: %w", context.DeadlineExceeded), "timed out"},
		{"unknown", errors.New("postgres://user:never-log-this@host/db"), "database operation failed"},
		{"untrusted SQLSTATE", &pgconn.PgError{Code: "never-log-this"}, "PostgreSQL rejected"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := chatDBStartupError("test stage", fmt.Errorf("wrapped: %w", tc.err)).Error()
			if !strings.HasPrefix(got, "test stage: ") || !strings.Contains(got, tc.want) || strings.Contains(got, "never-log-this") {
				t.Fatalf("unsafe or unhelpful diagnostic: %s", got)
			}
		})
	}
}

// A real, isolated database is mandatory in CI. No production credentials are used.
func chatTestDatabase(t *testing.T) string {
	t.Helper()
	if uri := os.Getenv("CHAT_TEST_DB_URL"); uri != "" {
		return uri
	}
	ctx := context.Background()
	container, err := postgrescontainer.Run(ctx, "postgres:17-alpine", postgrescontainer.WithDatabase("chat_test"), postgrescontainer.WithUsername("test"), postgrescontainer.WithPassword("test"), postgrescontainer.BasicWaitStrategies())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { container.Terminate(ctx) })
	uri, err := container.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	return uri
}
