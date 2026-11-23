package postgres

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/event"
)

// Queries using this predicate bind the event as e and the viewer as $2.
const eventReadableByUser = `(e.creator_id = $2 OR (
	e.status IN ('PUBLISHED','ONGOING','COMPLETED','CANCELLED') AND (
		e.visibility IN ('PUBLIC','UNLISTED') OR (e.visibility = 'PRIVATE' AND EXISTS (
			SELECT 1 FROM event_attendees a WHERE a.event_id = e.id AND a.user_id = $2 AND a.status IN ('GOING','WAITLISTED')
		))
	)
))`

type eventRepository struct {
	db *pgxpool.Pool
}

func NewEventRepository(db *pgxpool.Pool) *eventRepository {
	return &eventRepository{db: db}
}

func (r *eventRepository) HostedEvents(ctx context.Context, organizer uuid.UUID, offset int) (event.HostedPage, error) {
	rows, err := r.db.Query(ctx, `
		SELECT id, title, visibility, status, start_at, COALESCE(location_name, ''), COALESCE(city, '')
		FROM events WHERE creator_id = $1 AND status <> 'DELETED'
		ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
		organizer, event.HostedPageSize+1, offset)
	if err != nil {
		return event.HostedPage{}, err
	}
	defer rows.Close()

	page := event.HostedPage{Events: make([]event.HostedEvent, 0, event.HostedPageSize+1)}
	for rows.Next() {
		var e event.HostedEvent
		if err := rows.Scan(&e.ID, &e.Title, &e.Visibility, &e.Status, &e.StartAt, &e.Location.LocationName, &e.Location.City); err != nil {
			return event.HostedPage{}, err
		}
		page.Events = append(page.Events, e)
	}
	if err := rows.Err(); err != nil {
		return event.HostedPage{}, err
	}
	if len(page.Events) > event.HostedPageSize {
		page.Events = page.Events[:event.HostedPageSize]
		page.HasMore = true
	}
	return page, nil
}

func (r *eventRepository) Create(ctx context.Context, e *event.Event) error {
	return insertEvent(ctx, r.db, e)
}

type eventQueryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func insertEvent(ctx context.Context, db eventQueryer, e *event.Event) error {
	// Look up category_id by event_type name
	var categoryID uuid.UUID
	err := db.QueryRow(ctx,
		`SELECT id FROM event_categories WHERE name = $1 LIMIT 1`,
		e.EventType,
	).Scan(&categoryID)
	if err != nil {
		return err
	}
	e.CategoryID = categoryID

	query := `
		INSERT INTO events (
			id, creator_id, title, description, category_id, status, visibility,
			event_type, start_at, end_at, location, location_name, address, city, state, country,
			cover_image_url, cover_image_id, capacity, is_paid, ticket_price, attendee_count, version, currency, venue_time_zone
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
			ST_SetSRID(ST_MakePoint($11, $12), 4326)::geography,
			$13, $14, $15, $16, $17, $18, $19, $20, $21, CASE WHEN $25::text='INR' THEN $26::bigint/100.0 ELSE $22::numeric END, $23, $24, $25, $27
		) RETURNING created_at, updated_at, published_at
	`

	err = db.QueryRow(ctx, query,
		e.ID, e.CreatorID, e.Title, e.Description, e.CategoryID, e.Status, e.Visibility,
		e.EventType, e.StartAt, e.EndAt, e.Location.Longitude, e.Location.Latitude,
		e.Location.LocationName, e.Location.Address, e.Location.City, e.Location.State, e.Location.Country,
		e.CoverImageURL, e.CoverImageID, e.Capacity, e.IsPaid, e.TicketPrice, e.AttendeeCount, e.Version, e.Currency, e.TicketPriceMinor, e.VenueTimeZone,
	).Scan(&e.CreatedAt, &e.UpdatedAt, &e.PublishedAt)

	return err
}

func (r *eventRepository) FindByID(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*event.Event, error) {
	query := `
		SELECT 
			e.id, e.creator_id, e.title, e.description, e.category_id, e.status, e.visibility,
			e.event_type, e.start_at, e.end_at, e.venue_time_zone, ST_X(e.location::geometry), ST_Y(e.location::geometry),
			COALESCE(e.location_name, ''), COALESCE(e.address, ''), COALESCE(e.city, ''), COALESCE(e.state, ''), COALESCE(e.country, ''),
			e.cover_image_url, e.cover_image_id, e.capacity, e.is_paid, e.ticket_price, e.currency, CASE WHEN e.currency='INR' THEN (e.ticket_price*100)::bigint END, e.attendee_count, e.version, e.created_at, e.updated_at, e.published_at, e.cancelled_at, e.venue_changed_at,
			EXISTS(SELECT 1 FROM event_attendees ea WHERE ea.event_id = e.id AND ea.user_id = $2 AND ea.status = 'GOING') AS is_joined,
			EXISTS(SELECT 1 FROM event_bookmarks eb WHERE eb.event_id = e.id AND eb.user_id = $2) AS is_bookmarked,
			COALESCE((SELECT ea.status FROM event_attendees ea WHERE ea.event_id = e.id AND ea.user_id = $2 LIMIT 1), '') AS rsvp_status
		FROM events e WHERE e.id = $1 AND e.status != 'DELETED'
          AND ` + eventReadableByUser
	var e event.Event
	err := r.db.QueryRow(ctx, query, id, userID).Scan(
		&e.ID, &e.CreatorID, &e.Title, &e.Description, &e.CategoryID, &e.Status, &e.Visibility,
		&e.EventType, &e.StartAt, &e.EndAt, &e.VenueTimeZone, &e.Location.Longitude, &e.Location.Latitude,
		&e.Location.LocationName, &e.Location.Address, &e.Location.City, &e.Location.State, &e.Location.Country,
		&e.CoverImageURL, &e.CoverImageID, &e.Capacity, &e.IsPaid, &e.TicketPrice, &e.Currency, &e.TicketPriceMinor, &e.AttendeeCount, &e.Version, &e.CreatedAt, &e.UpdatedAt, &e.PublishedAt, &e.CancelledAt, &e.VenueChangedAt,
		&e.IsJoined, &e.IsBookmarked, &e.RSVPStatus,
	)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, event.ErrEventNotFound
		}
		return nil, err
	}
	return &e, nil
}

func (r *eventRepository) Update(ctx context.Context, e *event.Event) error {
	// RSVP, withdrawal and account deletion all acquire this event row first.
	// The count seen by the edit form may already be stale.
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var previousCapacity *int
	var confirmed int
	var previousVenueName string
	err = tx.QueryRow(ctx, `SELECT capacity, attendee_count, COALESCE(location_name, '') FROM events
		WHERE id = $1 AND version = $2 AND status != 'DELETED' FOR UPDATE`,
		e.ID, e.Version).Scan(&previousCapacity, &confirmed, &previousVenueName)
	if errors.Is(err, pgx.ErrNoRows) {
		return event.ErrVersionConflict
	}
	if err != nil {
		return err
	}

	capacityChanged := (previousCapacity == nil) != (e.Capacity == nil) ||
		(previousCapacity != nil && e.Capacity != nil && *previousCapacity != *e.Capacity)
	if capacityChanged {
		if e.Capacity != nil && *e.Capacity < confirmed {
			return &event.FieldError{Field: "capacity", Message: fmt.Sprintf("Capacity must be at least %d to keep all confirmed attendees.", confirmed)}
		}
		if e.Status == event.StatusPublished && e.StartAt.After(time.Now()) && !e.IsPaid {
			promoted, err := promoteWaitlist(ctx, tx, e.ID, e.Capacity, confirmed)
			if err != nil {
				return err
			}
			confirmed += promoted
		}
	}

	query := `
		UPDATE events SET 
			title = $1, description = $2, status = $3, visibility = $4,
			start_at = $5, end_at = $6, venue_time_zone = $26, location = ST_SetSRID(ST_MakePoint($7, $8), 4326)::geography,
			location_name = $9::text, address = $10::text, city = $11::text, state = $12::text, country = $13::text,
			cover_image_url = $14, cover_image_id = $15, capacity = $16, is_paid = $17, ticket_price = CASE WHEN $24::text='INR' THEN $25::bigint/100.0 ELSE $18::numeric END, currency=$24,
			event_type = $21::text, category_id = (SELECT id FROM event_categories WHERE name = $21::text),
			venue_changed_at = CASE WHEN status IN ('PUBLISHED', 'ONGOING') AND ($23 OR
				ROW(COALESCE(address, ''), COALESCE(city, ''), COALESCE(state, ''), COALESCE(country, ''), ST_X(location::geometry), ST_Y(location::geometry))
				IS DISTINCT FROM ROW($10::text, $11::text, $12::text, $13::text, $7::float8, $8::float8))
				THEN NOW() ELSE venue_changed_at END,
			attendee_count = $22, version = version + 1, updated_at = NOW()
		WHERE id = $19 AND version = $20 AND status != 'DELETED'
		RETURNING version, updated_at, category_id, venue_changed_at,
			COALESCE((SELECT status FROM event_attendees a WHERE a.event_id = events.id AND a.user_id = events.creator_id), '')
	`

	err = tx.QueryRow(ctx, query,
		e.Title, e.Description, e.Status, e.Visibility,
		e.StartAt, e.EndAt, e.Location.Longitude, e.Location.Latitude,
		e.Location.LocationName, e.Location.Address, e.Location.City, e.Location.State, e.Location.Country,
		e.CoverImageURL, e.CoverImageID, e.Capacity, e.IsPaid, e.TicketPrice, e.ID, e.Version, e.EventType, confirmed,
		strings.TrimSpace(previousVenueName) != strings.TrimSpace(e.Location.LocationName), e.Currency, e.TicketPriceMinor, e.VenueTimeZone,
	).Scan(&e.Version, &e.UpdatedAt, &e.CategoryID, &e.VenueChangedAt, &e.RSVPStatus)

	if err != nil {
		return err
	}
	e.AttendeeCount = confirmed
	e.IsJoined = e.RSVPStatus == "GOING"
	return tx.Commit(ctx)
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
