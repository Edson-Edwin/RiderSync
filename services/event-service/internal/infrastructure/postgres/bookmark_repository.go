package postgres

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/event"
)

// BookmarkRepository handles event bookmark persistence
type BookmarkRepository struct {
	db *pgxpool.Pool
}

func NewBookmarkRepository(db *pgxpool.Pool) *BookmarkRepository {
	return &BookmarkRepository{db: db}
}

// AddBookmark adds a bookmark for a user/event pair (idempotent)
func (r *BookmarkRepository) AddBookmark(ctx context.Context, eventID, userID uuid.UUID) error {
	var visibleID uuid.UUID
	err := r.db.QueryRow(ctx, `
		WITH visible AS (
			SELECT e.id FROM events e WHERE e.id = $1 AND e.status != 'DELETED'
			AND `+eventReadableByUser+` FOR SHARE
		), saved AS (
			INSERT INTO event_bookmarks (event_id, user_id, created_at)
			SELECT id, $2, NOW() FROM visible
			ON CONFLICT (event_id, user_id) DO NOTHING
		)
		SELECT id FROM visible
	`, eventID, userID).Scan(&visibleID)
	if errors.Is(err, pgx.ErrNoRows) {
		return event.ErrEventNotFound
	}
	return err
}

// RemoveBookmark removes a bookmark
func (r *BookmarkRepository) RemoveBookmark(ctx context.Context, eventID, userID uuid.UUID) error {
	_, err := r.db.Exec(ctx,
		`DELETE FROM event_bookmarks WHERE event_id = $1 AND user_id = $2`,
		eventID, userID,
	)
	return err
}

// IsBookmarked checks if an event is bookmarked by a user
func (r *BookmarkRepository) IsBookmarked(ctx context.Context, eventID, userID uuid.UUID) (bool, error) {
	var exists bool
	err := r.db.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM event_bookmarks WHERE event_id = $1 AND user_id = $2)`,
		eventID, userID,
	).Scan(&exists)
	return exists, err
}
