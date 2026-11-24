package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/attendee"
	"github.com/ridersync/event-service/internal/domain/event"
)

type attendeeRepository struct {
	db *pgxpool.Pool
}

func NewAttendeeRepository(db *pgxpool.Pool) *attendeeRepository {
	return &attendeeRepository{db: db}
}

// RSVPTx handles the RSVP concurrency lock
func (r *attendeeRepository) RSVPTx(ctx context.Context, eventID, userID uuid.UUID) (attendee.Status, error) {
	var finalStatus attendee.Status

	tx, err := r.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)

	// 1. Lock the Event Row
	var capacity *int
	var currentCount int
	var status string
	var privateRegistration bool
	var startAt time.Time
	var paid bool
	err = tx.QueryRow(ctx, `SELECT capacity, attendee_count, status, start_at, COALESCE(is_paid,false), visibility = 'PRIVATE' AND creator_id <> $2
		FROM events e WHERE e.id = $1 AND e.status != 'DELETED' AND `+eventReadableByUser+` FOR UPDATE`, eventID, userID).Scan(&capacity, &currentCount, &status, &startAt, &paid, &privateRegistration)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", event.ErrEventNotFound
		}
		return "", err
	}

	if status != "PUBLISHED" || !startAt.After(time.Now()) {
		return "", attendee.ErrRegistrationClosed
	}
	if paid {
		return "", attendee.ErrPaidRegistration
	}
	// 2. Check existing RSVP
	var existingStatus string
	err = tx.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id = $1 AND user_id = $2", eventID, userID).Scan(&existingStatus)
	if err == nil {
		switch attendee.Status(existingStatus) {
		case attendee.StatusGoing, attendee.StatusWaitlisted:
			// A retry after a lost response finds the same registration or its promotion.
			return attendee.Status(existingStatus), nil
		case attendee.StatusRejected:
			return "", attendee.ErrRejectedRegistration
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}

	if privateRegistration {
		return "", event.ErrEventNotFound
	}

	// Earlier versions could raise capacity without promoting existing waiters.
	// Offer them available seats before accepting a new signup.
	promoted, err := promoteWaitlist(ctx, tx, eventID, capacity, currentCount)
	if err != nil {
		return "", err
	}
	currentCount += promoted

	// 3. Determine Status
	finalStatus = attendee.StatusGoing
	if capacity != nil && currentCount >= *capacity {
		finalStatus = attendee.StatusWaitlisted
	}

	// 4. Upsert Attendee
	upsertQuery := `
		INSERT INTO event_attendees (event_id, user_id, status, created_at, updated_at)
		VALUES ($1, $2, $3, statement_timestamp(), statement_timestamp())
		ON CONFLICT (event_id, user_id) 
		DO UPDATE SET status = EXCLUDED.status, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at
	`
	_, err = tx.Exec(ctx, upsertQuery, eventID, userID, finalStatus)
	if err != nil {
		return "", err
	}

	if finalStatus == attendee.StatusGoing {
		currentCount++
	}
	if promoted > 0 || finalStatus == attendee.StatusGoing {
		_, err = tx.Exec(ctx, "UPDATE events SET attendee_count = $2, updated_at = NOW() WHERE id = $1", eventID, currentCount)
		if err != nil {
			return "", err
		}
	}

	return finalStatus, tx.Commit(ctx)
}

func (r *attendeeRepository) CancelRSVPTx(ctx context.Context, eventID, userID uuid.UUID) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	// 1. Lock the Event Row
	var capacity *int
	var currentCount int
	var eventStatus string
	var startAt time.Time
	var paid bool
	err = tx.QueryRow(ctx, `SELECT capacity, attendee_count,status,start_at,COALESCE(is_paid,false)
		FROM events e WHERE e.id = $1 AND e.status != 'DELETED' AND `+eventReadableByUser+` FOR UPDATE`, eventID, userID).
		Scan(&capacity, &currentCount, &eventStatus, &startAt, &paid)
	if errors.Is(err, pgx.ErrNoRows) {
		return event.ErrEventNotFound
	}
	if err != nil {
		return err
	}

	if paid {
		return attendee.ErrPaidCancellation
	}

	// 2. Get User Status
	var status string
	err = tx.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id = $1 AND user_id = $2 FOR UPDATE", eventID, userID).Scan(&status)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return attendee.ErrNotRegistered
		}
		return err
	}

	switch attendee.Status(status) {
	case attendee.StatusCancelled:
		return nil
	case attendee.StatusRejected:
		return attendee.ErrNotRegistered
	}
	// 3. Mark as Cancelled
	_, err = tx.Exec(ctx, "UPDATE event_attendees SET status = 'CANCELLED', updated_at = NOW() WHERE event_id = $1 AND user_id = $2", eventID, userID)
	if err != nil {
		var dbErr *pgconn.PgError
		if errors.As(err, &dbErr) && dbErr.Code == "23514" && dbErr.ConstraintName == "event_admitted_status_immutable" {
			return attendee.ErrAlreadyAdmitted
		}
		return err
	}

	if status == string(attendee.StatusGoing) {
		currentCount--
		if eventStatus == "PUBLISHED" && startAt.After(time.Now()) {
			promoted, err := promoteWaitlist(ctx, tx, eventID, capacity, currentCount)
			if err != nil {
				return err
			}
			currentCount += promoted
		}
		if _, err := tx.Exec(ctx, "UPDATE events SET attendee_count = $2, updated_at = NOW() WHERE id = $1", eventID, currentCount); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

// The caller holds the event row lock. A nil LIMIT promotes the whole queue.
// Capture a durable event for every promotion in the same transaction.
func promoteWaitlist(ctx context.Context, tx pgx.Tx, eventID uuid.UUID, capacity *int, confirmed int) (int, error) {
	var slots *int
	if capacity != nil {
		available := *capacity - confirmed
		if available <= 0 {
			return 0, nil
		}
		slots = &available
	}
	result, err := tx.Exec(ctx, `
		WITH waiting AS (
			SELECT user_id FROM event_attendees
			WHERE event_id = $1 AND status = 'WAITLISTED'
			ORDER BY created_at, user_id LIMIT $2
		), promoted AS (
			UPDATE event_attendees a SET status = 'GOING', updated_at = statement_timestamp()
			FROM waiting w WHERE a.event_id = $1 AND a.user_id = w.user_id
			RETURNING a.event_id, a.user_id
		)
		INSERT INTO event_outbox (aggregate_type, aggregate_id, event_type, payload)
		SELECT 'event', event_id, 'WAITLIST_PROMOTED', jsonb_build_object('event_id', event_id, 'user_id', user_id)
		FROM promoted`, eventID, slots)
	return int(result.RowsAffected()), err
}

// VenueChanges lists relocations affecting this rider's active RSVPs, independent
// of the discovery radius. A venue move can put the meetup outside that radius.
func (r *attendeeRepository) VenueChanges(ctx context.Context, userID uuid.UUID) ([]attendee.VenueChange, error) {
	rows, err := r.db.Query(ctx, `
		SELECT e.id, e.title, COALESCE(e.location_name, ''), COALESCE(e.city, ''), e.venue_changed_at
		FROM event_attendees a JOIN events e ON e.id = a.event_id
		WHERE a.user_id = $1 AND a.status IN ('GOING','WAITLISTED')
		  AND e.status IN ('PUBLISHED','ONGOING')
		  AND (e.status = 'ONGOING' OR COALESCE(e.end_at, e.start_at) >= NOW())
		  AND e.venue_changed_at >= a.created_at
		ORDER BY e.start_at, e.id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return pgx.CollectRows(rows, pgx.RowToStructByPos[attendee.VenueChange])
}
