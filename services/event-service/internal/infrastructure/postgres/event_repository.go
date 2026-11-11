package postgres

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/event"
)

type eventRepository struct {
	db *pgxpool.Pool
}

func NewEventRepository(db *pgxpool.Pool) event.Repository {
	return &eventRepository{db: db}
}

func (r *eventRepository) Create(ctx context.Context, e *event.Event) error {
	// Look up category_id by event_type name
	var categoryID uuid.UUID
	err := r.db.QueryRow(ctx,
		`SELECT id FROM event_categories WHERE name = $1 LIMIT 1`,
		e.EventType,
	).Scan(&categoryID)
	if err != nil {
		// Use a fallback OTHERS category if not found
		_ = r.db.QueryRow(ctx,
			`SELECT id FROM event_categories WHERE name = 'OTHERS' LIMIT 1`,
		).Scan(&categoryID)
	}
	e.CategoryID = categoryID

	query := `
		INSERT INTO events (
			id, creator_id, title, description, category_id, status, visibility,
			event_type, start_at, end_at, location, location_name, address, city, state, country,
			cover_image_url, cover_image_id, capacity, is_paid, ticket_price, attendee_count, version
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
			ST_SetSRID(ST_MakePoint($11, $12), 4326)::geography,
			$13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24
		) RETURNING created_at, updated_at, published_at
	`

	err = r.db.QueryRow(ctx, query,
		e.ID, e.CreatorID, e.Title, e.Description, e.CategoryID, e.Status, e.Visibility,
		e.EventType, e.StartAt, e.EndAt, e.Location.Longitude, e.Location.Latitude,
		e.Location.LocationName, e.Location.Address, e.Location.City, e.Location.State, e.Location.Country,
		e.CoverImageURL, e.CoverImageID, e.Capacity, e.IsPaid, e.TicketPrice, e.AttendeeCount, e.Version,
	).Scan(&e.CreatedAt, &e.UpdatedAt, &e.PublishedAt)

	return err
}

func (r *eventRepository) FindByID(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*event.Event, error) {
	query := `
		SELECT 
			e.id, e.creator_id, e.title, e.description, e.category_id, e.status, e.visibility,
			e.event_type, e.start_at, e.end_at, ST_X(e.location::geometry), ST_Y(e.location::geometry),
			e.location_name, e.address, e.city, e.state, e.country,
			e.cover_image_url, e.cover_image_id, e.capacity, e.is_paid, e.ticket_price, e.attendee_count, e.version, e.created_at, e.updated_at, e.published_at, e.cancelled_at,
			EXISTS(SELECT 1 FROM event_attendees ea WHERE ea.event_id = e.id AND ea.user_id = $2 AND ea.status = 'GOING') AS is_joined,
			EXISTS(SELECT 1 FROM event_bookmarks eb WHERE eb.event_id = e.id AND eb.user_id = $2) AS is_bookmarked,
			COALESCE((SELECT ea.status FROM event_attendees ea WHERE ea.event_id = e.id AND ea.user_id = $2 LIMIT 1), '') AS rsvp_status
		FROM events e WHERE e.id = $1 AND e.status != 'DELETED'
          AND (e.creator_id = $2 OR (e.status IN ('PUBLISHED','ONGOING','COMPLETED','CANCELLED')
            AND (e.visibility IN ('PUBLIC','UNLISTED') OR EXISTS (
              SELECT 1 FROM event_attendees a WHERE a.event_id=e.id AND a.user_id=$2 AND a.status IN ('GOING','WAITLISTED')
            ))))
	`
	var e event.Event
	err := r.db.QueryRow(ctx, query, id, userID).Scan(
		&e.ID, &e.CreatorID, &e.Title, &e.Description, &e.CategoryID, &e.Status, &e.Visibility,
		&e.EventType, &e.StartAt, &e.EndAt, &e.Location.Longitude, &e.Location.Latitude,
		&e.Location.LocationName, &e.Location.Address, &e.Location.City, &e.Location.State, &e.Location.Country,
		&e.CoverImageURL, &e.CoverImageID, &e.Capacity, &e.IsPaid, &e.TicketPrice, &e.AttendeeCount, &e.Version, &e.CreatedAt, &e.UpdatedAt, &e.PublishedAt, &e.CancelledAt,
		&e.IsJoined, &e.IsBookmarked, &e.RSVPStatus,
	)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errors.New("event not found")
		}
		return nil, err
	}
	return &e, nil
}

func (r *eventRepository) Update(ctx context.Context, e *event.Event) error {
	query := `
		UPDATE events SET 
			title = $1, description = $2, status = $3, visibility = $4,
			start_at = $5, end_at = $6, location = ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography,
			location_name = $9, address = $10, city = $11, state = $12, country = $13,
			cover_image_url = $14, cover_image_id = $15, capacity = $16, is_paid = $17, ticket_price = $18,
			version = version + 1, updated_at = NOW()
		WHERE id = $19 AND version = $20 AND status != 'DELETED'
		RETURNING version, updated_at
	`

	err := r.db.QueryRow(ctx, query,
		e.Title, e.Description, e.Status, e.Visibility,
		e.StartAt, e.EndAt, e.Location.Longitude, e.Location.Latitude,
		e.Location.LocationName, e.Location.Address, e.Location.City, e.Location.State, e.Location.Country,
		e.CoverImageURL, e.CoverImageID, e.Capacity, e.IsPaid, e.TicketPrice, e.ID, e.Version,
	).Scan(&e.Version, &e.UpdatedAt)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return errors.New("EVENT_VERSION_CONFLICT")
		}
		return err
	}
	return nil
}

func (r *eventRepository) Delete(ctx context.Context, id uuid.UUID) error {
	// Soft delete by setting status to DELETED
	result, err := r.db.Exec(ctx,
		`UPDATE events SET status = 'DELETED', updated_at = NOW() WHERE id = $1 AND status != 'DELETED'`,
		id,
	)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return errors.New("event not found or already deleted")
	}
	return nil
}
