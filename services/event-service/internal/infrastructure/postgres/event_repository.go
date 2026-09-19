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
	query := `
		INSERT INTO events (
			id, creator_id, title, description, category_id, status, visibility,
			event_type, start_at, end_at, location, location_name, address, city, state, country,
			cover_image_id, capacity, attendee_count, version
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
			ST_SetSRID(ST_MakePoint($11, $12), 4326)::geography,
			$13, $14, $15, $16, $17, $18, $19, $20, $21
		) RETURNING created_at, updated_at
	`
	
	err := r.db.QueryRow(ctx, query,
		e.ID, e.CreatorID, e.Title, e.Description, e.CategoryID, e.Status, e.Visibility,
		e.EventType, e.StartAt, e.EndAt, e.Location.Longitude, e.Location.Latitude,
		e.Location.LocationName, e.Location.Address, e.Location.City, e.Location.State, e.Location.Country,
		e.CoverImageID, e.Capacity, e.AttendeeCount, e.Version,
	).Scan(&e.CreatedAt, &e.UpdatedAt)

	return err
}

func (r *eventRepository) FindByID(ctx context.Context, id uuid.UUID) (*event.Event, error) {
	query := `
		SELECT 
			id, creator_id, title, description, category_id, status, visibility,
			event_type, start_at, end_at, ST_X(location::geometry), ST_Y(location::geometry),
			location_name, address, city, state, country,
			cover_image_id, capacity, attendee_count, version, created_at, updated_at, published_at, cancelled_at
		FROM events WHERE id = $1 AND status != 'DELETED'
	`
	var e event.Event
	err := r.db.QueryRow(ctx, query, id).Scan(
		&e.ID, &e.CreatorID, &e.Title, &e.Description, &e.CategoryID, &e.Status, &e.Visibility,
		&e.EventType, &e.StartAt, &e.EndAt, &e.Location.Longitude, &e.Location.Latitude,
		&e.Location.LocationName, &e.Location.Address, &e.Location.City, &e.Location.State, &e.Location.Country,
		&e.CoverImageID, &e.Capacity, &e.AttendeeCount, &e.Version, &e.CreatedAt, &e.UpdatedAt, &e.PublishedAt, &e.CancelledAt,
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
			cover_image_id = $14, capacity = $15, version = version + 1, updated_at = NOW()
		WHERE id = $16 AND version = $17
		RETURNING version, updated_at
	`
	
	err := r.db.QueryRow(ctx, query,
		e.Title, e.Description, e.Status, e.Visibility,
		e.StartAt, e.EndAt, e.Location.Longitude, e.Location.Latitude,
		e.Location.LocationName, e.Location.Address, e.Location.City, e.Location.State, e.Location.Country,
		e.CoverImageID, e.Capacity, e.ID, e.Version,
	).Scan(&e.Version, &e.UpdatedAt)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return errors.New("EVENT_VERSION_CONFLICT")
		}
		return err
	}
	return nil
}
