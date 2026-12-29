package tests

import (
	"context"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/attendee"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/testcontainers/testcontainers-go"
	postgrescontainer "github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"
)

func TestRSVPConcurrency(t *testing.T) {
	ctx := context.Background()

	// 1. Spin up PostgreSQL test container
	pgContainer, err := postgrescontainer.RunContainer(ctx,
		testcontainers.WithImage("postgis/postgis:15-3.3-alpine"),
		postgrescontainer.WithDatabase("events_test"),
		postgrescontainer.WithUsername("testuser"),
		postgrescontainer.WithPassword("testpass"),
		postgrescontainer.WithInitScripts(
			filepath.Join("..", "migrations", "001_initial_schema.up.sql"),
			filepath.Join("..", "migrations", "002_events_enhancement.up.sql"),
			filepath.Join("..", "migrations", "003_add_ticketing.up.sql"),
		),
		testcontainers.WithWaitStrategy(
			wait.ForLog("database system is ready to accept connections").WithOccurrence(2).WithStartupTimeout(10*time.Second),
		),
	)
	if err != nil {
		t.Fatalf("failed to start postgres container: %s", err)
	}
	defer pgContainer.Terminate(ctx)

	connStr, err := pgContainer.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		t.Fatalf("failed to get connection string: %s", err)
	}

	pool, err := pgxpool.New(ctx, connStr)
	if err != nil {
		t.Fatalf("Failed to connect to database: %v", err)
	}
	defer pool.Close()

	// 1. Setup: Create a Category and an Event with Capacity = 10
	catID := uuid.New()
	_, err = pool.Exec(ctx, "INSERT INTO event_categories (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING", catID, "TEST_CATEGORY")
	if err != nil {
		t.Fatalf("Failed to create category: %v", err)
	}

	eventID := uuid.New()
	capacity := 10
	_, err = pool.Exec(ctx, `
		INSERT INTO events (
			id, creator_id, title, category_id, status, visibility, event_type, 
			start_at, location, capacity, attendee_count
		) VALUES (
			$1, $2, 'Concurrency Test Event', $3, 'PUBLISHED', 'PUBLIC', 'MEETUP',
			NOW() + INTERVAL '1 day', ST_SetSRID(ST_MakePoint(0,0), 4326)::geography, $4, 0
		)
	`, eventID, uuid.New(), catID, capacity)

	if err != nil {
		t.Fatalf("Failed to insert test event: %v", err)
	}

	defer pool.Exec(ctx, "DELETE FROM events WHERE id = $1", eventID)

	// 2. Concurrency Test: 100 goroutines attempt to RSVP simultaneously
	repo := postgres.NewAttendeeRepository(pool)

	workers := 100
	var wg sync.WaitGroup
	wg.Add(workers)

	results := make(chan attendee.Status, workers)
	errorsChan := make(chan error, workers)

	t.Log("Firing 100 simultaneous RSVP requests...")

	for i := 0; i < workers; i++ {
		go func() {
			defer wg.Done()
			userID := uuid.New()
			status, err := repo.RSVPTx(ctx, eventID, userID)
			if err != nil {
				errorsChan <- err
				return
			}
			results <- status
		}()
	}

	wg.Wait()
	close(results)
	close(errorsChan)

	// 3. Verification
	goingCount := 0
	waitlistCount := 0
	errorCount := 0

	for s := range results {
		if s == attendee.StatusGoing {
			goingCount++
		} else if s == attendee.StatusWaitlisted {
			waitlistCount++
		}
	}

	for err := range errorsChan {
		t.Logf("Worker error: %v", err)
		errorCount++
	}

	t.Logf("Results -> GOING: %d, WAITLISTED: %d, ERRORS: %d", goingCount, waitlistCount, errorCount)
	if errorCount != 0 {
		t.Fatalf("concurrent RSVP requests returned %d errors", errorCount)
	}

	if goingCount != capacity {
		t.Errorf("Expected exactly %d GOING, got %d", capacity, goingCount)
	}
	if waitlistCount != (workers - capacity - errorCount) {
		t.Errorf("Expected exactly %d WAITLISTED, got %d", (workers - capacity - errorCount), waitlistCount)
	}

	// Verify DB state
	var dbCount int
	pool.QueryRow(ctx, "SELECT attendee_count FROM events WHERE id = $1", eventID).Scan(&dbCount)
	if dbCount != capacity {
		t.Errorf("Database attendee_count mismatch: expected %d, got %d", capacity, dbCount)
	}

	// A cancellation promotes the earliest waiting rider exactly once.
	var leaving, earliest uuid.UUID
	if err := pool.QueryRow(ctx, "SELECT user_id FROM event_attendees WHERE event_id=$1 AND status='GOING' LIMIT 1", eventID).Scan(&leaving); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT user_id FROM event_attendees WHERE event_id=$1 AND status='WAITLISTED' ORDER BY created_at ASC LIMIT 1", eventID).Scan(&earliest); err != nil {
		t.Fatal(err)
	}
	// Make ordering unambiguous even on hosts with coarse timestamp resolution.
	if _, err := pool.Exec(ctx, "UPDATE event_attendees SET created_at=NOW()-INTERVAL '1 day' WHERE event_id=$1 AND user_id=$2", eventID, earliest); err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := repo.CancelRSVPTx(ctx, eventID, leaving); err != nil {
			t.Fatal(err)
		}
		var promoted, cancelled string
		if err := pool.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id=$1 AND user_id=$2", eventID, earliest).Scan(&promoted); err != nil {
			t.Fatal(err)
		}
		if err := pool.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id=$1 AND user_id=$2", eventID, leaving).Scan(&cancelled); err != nil {
			t.Fatal(err)
		}
		if err := pool.QueryRow(ctx, "SELECT attendee_count FROM events WHERE id=$1", eventID).Scan(&dbCount); err != nil {
			t.Fatal(err)
		}
		var waiting int
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM event_attendees WHERE event_id=$1 AND status='WAITLISTED'", eventID).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if promoted != "GOING" || cancelled != "CANCELLED" || dbCount != capacity || waiting != workers-capacity-1 {
			t.Fatalf("cancellation/retry changed capacity or FIFO: promoted=%s cancelled=%s count=%d waiting=%d", promoted, cancelled, dbCount, waiting)
		}
	}
	t.Log("FIFO promotion and repeated cancellation preserved capacity and persisted attendance")
}
