package postgres

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"

	"github.com/ridersync/event-service/internal/domain/event"
)

func setupTestDB(t *testing.T) (*pgxpool.Pool, func()) {
	ctx := context.Background()

	dbName := "testdb"
	dbUser := "testuser"
	dbPassword := "testpassword"

	postgresContainer, err := postgres.RunContainer(ctx,
		testcontainers.WithImage("postgis/postgis:15-3.3"),
		postgres.WithDatabase(dbName),
		postgres.WithUsername(dbUser),
		postgres.WithPassword(dbPassword),
		testcontainers.WithWaitStrategy(
			wait.ForLog("database system is ready to accept connections").
				WithOccurrence(2).
				WithStartupTimeout(30*time.Second),
		),
	)
	if err != nil {
		t.Skipf("failed to start postgres container: %s", err)
		return nil, func() {}
	}

	connStr, err := postgresContainer.ConnectionString(ctx, "sslmode=disable")
	require.NoError(t, err)

	pool, err := pgxpool.New(ctx, connStr)
	require.NoError(t, err)

	// Create tables
	_, err = pool.Exec(ctx, `
		CREATE EXTENSION IF NOT EXISTS postgis;
		CREATE TABLE event_categories (
			id UUID PRIMARY KEY,
			name VARCHAR(255) NOT NULL
		);
		INSERT INTO event_categories (id, name) VALUES ('00000000-0000-0000-0000-000000000001', 'CONCERT');
		INSERT INTO event_categories (id, name) VALUES ('00000000-0000-0000-0000-000000000002', 'OTHERS');
		CREATE TABLE events (
			id UUID PRIMARY KEY,
			creator_id UUID NOT NULL,
			title VARCHAR(255) NOT NULL,
			description TEXT NOT NULL,
			category_id UUID NOT NULL,
			status VARCHAR(50) NOT NULL,
			visibility VARCHAR(50) NOT NULL,
			event_type VARCHAR(50) NOT NULL,
			start_at TIMESTAMP NOT NULL,
			end_at TIMESTAMP,
			venue_time_zone VARCHAR(128),
			location geography(Point, 4326),
			location_name VARCHAR(255),
			address VARCHAR(255),
			city VARCHAR(255),
			state VARCHAR(255),
			country VARCHAR(255),
			cover_image_url TEXT,
			cover_image_id TEXT,
			capacity INT,
			is_paid BOOLEAN,
			ticket_price DECIMAL,
			currency text,
			attendee_count INT,
			version INT,
			created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
			published_at TIMESTAMP,
			cancelled_at TIMESTAMP,
			venue_changed_at TIMESTAMPTZ
		);
		CREATE TABLE event_attendees (
			event_id UUID,
			user_id UUID,
			status VARCHAR(50)
		);
		CREATE TABLE event_bookmarks (
			event_id UUID,
			user_id UUID
		);
	`)
	require.NoError(t, err)

	cleanup := func() {
		pool.Close()
		postgresContainer.Terminate(ctx)
	}

	return pool, cleanup
}

func TestEventRepository(t *testing.T) {
	pool, cleanup := setupTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	repo := NewEventRepository(pool)
	ctx := context.Background()

	t.Run("Create and Find Event", func(t *testing.T) {
		e := &event.Event{
			ID:          uuid.New(),
			CreatorID:   uuid.New(),
			Title:       "Test Event",
			Description: "Test Description",
			EventType:   "CONCERT",
			Status:      event.StatusPublished,
			Visibility:  event.VisibilityPublic,
			StartAt:     time.Now().Truncate(time.Microsecond).UTC(), // Postgres microsecond precision
			Location: event.Location{
				Latitude:     40.0,
				Longitude:    -74.0,
				LocationName: "Test Location",
			},
			Version: 1,
		}

		err := repo.Create(ctx, e)
		assert.NoError(t, err)

		found, err := repo.FindByID(ctx, e.ID, e.CreatorID)
		assert.NoError(t, err)
		assert.NotNil(t, found)
		assert.Equal(t, e.Title, found.Title)
		assert.Equal(t, "CONCERT", found.EventType)
		assert.False(t, found.IsJoined)
		assert.Empty(t, found.RSVPStatus)

		waitlistedUser := uuid.New()
		_, err = pool.Exec(ctx, `INSERT INTO event_attendees (event_id, user_id, status) VALUES ($1, $2, 'WAITLISTED')`, e.ID, waitlistedUser)
		require.NoError(t, err)
		waitlisted, err := repo.FindByID(ctx, e.ID, waitlistedUser)
		require.NoError(t, err)
		assert.False(t, waitlisted.IsJoined)
		assert.Equal(t, "WAITLISTED", waitlisted.RSVPStatus)
		unrelated, err := repo.FindByID(ctx, e.ID, uuid.New())
		require.NoError(t, err)
		assert.Empty(t, unrelated.RSVPStatus)
	})

	t.Run("Update Event", func(t *testing.T) {
		e := &event.Event{
			ID:          uuid.New(),
			CreatorID:   uuid.New(),
			Title:       "Initial Title",
			Description: "Desc",
			EventType:   "CONCERT",
			Status:      event.StatusPublished,
			Visibility:  event.VisibilityPublic,
			StartAt:     time.Now().Truncate(time.Microsecond).UTC(),
			Version:     1,
		}
		require.NoError(t, repo.Create(ctx, e))

		e.Title = "Updated Title"
		err := repo.Update(ctx, e)
		assert.NoError(t, err)
		assert.Equal(t, int64(2), e.Version) // Check version bump

		found, _ := repo.FindByID(ctx, e.ID, e.CreatorID)
		assert.Equal(t, "Updated Title", found.Title)
		assert.Equal(t, int64(2), found.Version)
	})

	t.Run("Delete Event", func(t *testing.T) {
		e := &event.Event{
			ID:          uuid.New(),
			CreatorID:   uuid.New(),
			Title:       "To Be Deleted",
			Description: "Desc",
			EventType:   "OTHERS",
			Status:      event.StatusPublished,
			Visibility:  event.VisibilityPublic,
			StartAt:     time.Now().Truncate(time.Microsecond).UTC(),
			Version:     1,
		}
		require.NoError(t, repo.Create(ctx, e))

		err := repo.Delete(ctx, e.ID)
		assert.NoError(t, err)

		// Should not be found after deletion (as status is DELETED)
		_, err = repo.FindByID(ctx, e.ID, e.CreatorID)
		assert.Error(t, err)
		assert.Equal(t, "event not found", err.Error())
	})
}
