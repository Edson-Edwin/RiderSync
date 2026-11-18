package postgres

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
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
		return "", errors.New("event is not accepting registrations")
	}
	if paid {
		return "", errors.New("paid events require confirmed payment; checkout is currently unavailable")
	}
	// 2. Check existing RSVP
	var existingStatus string
	err = tx.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id = $1 AND user_id = $2", eventID, userID).Scan(&existingStatus)
	if err == nil {
		if existingStatus == string(attendee.StatusGoing) || existingStatus == string(attendee.StatusWaitlisted) {
			return "", errors.New("already rsvped")
		}
		// If cancelled previously, we will UPDATE it below
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}

	if privateRegistration {
		return "", event.ErrEventNotFound
	}

	// 3. Determine Status
	finalStatus = attendee.StatusGoing
	if capacity != nil && currentCount >= *capacity {
		finalStatus = attendee.StatusWaitlisted
	}

	// 4. Upsert Attendee
	upsertQuery := `
		INSERT INTO event_attendees (event_id, user_id, status, updated_at) 
		VALUES ($1, $2, $3, NOW()) 
		ON CONFLICT (event_id, user_id) 
		DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
	`
	_, err = tx.Exec(ctx, upsertQuery, eventID, userID, finalStatus)
	if err != nil {
		return "", err
	}

	// 5. Update Attendee Count only if GOING
	if finalStatus == attendee.StatusGoing {
		_, err = tx.Exec(ctx, "UPDATE events SET attendee_count = attendee_count + 1, updated_at = NOW() WHERE id = $1", eventID)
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
	err = tx.QueryRow(ctx, `SELECT capacity, attendee_count FROM events e WHERE e.id = $1 AND e.status != 'DELETED'
		AND `+eventReadableByUser+` FOR UPDATE`, eventID, userID).Scan(&capacity, &currentCount)
	if errors.Is(err, pgx.ErrNoRows) {
		return event.ErrEventNotFound
	}
	if err != nil {
		return err
	}

	// 2. Get User Status
	var status string
	err = tx.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id = $1 AND user_id = $2 FOR UPDATE", eventID, userID).Scan(&status)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return errors.New("not rsvped")
		}
		return err
	}

	// 3. Mark as Cancelled
	_, err = tx.Exec(ctx, "UPDATE event_attendees SET status = 'CANCELLED', updated_at = NOW() WHERE event_id = $1 AND user_id = $2", eventID, userID)
	if err != nil {
		return err
	}

	if status == string(attendee.StatusGoing) {
		// Decrement Count
		_, err = tx.Exec(ctx, "UPDATE events SET attendee_count = attendee_count - 1 WHERE id = $1", eventID)
		if err != nil {
			return err
		}

		// Promote Waitlist (FIFO)
		if capacity != nil {
			promoteQuery := `
				UPDATE event_attendees SET status = 'GOING', updated_at = NOW()
				WHERE event_id = $1 AND user_id = (
					SELECT user_id FROM event_attendees 
					WHERE event_id = $1 AND status = 'WAITLISTED' 
					ORDER BY created_at ASC LIMIT 1
				) RETURNING user_id
			`
			var promotedUserID uuid.UUID
			err = tx.QueryRow(ctx, promoteQuery, eventID).Scan(&promotedUserID)
			if err == nil {
				// Re-increment Count because we promoted someone
				_, err = tx.Exec(ctx, "UPDATE events SET attendee_count = attendee_count + 1 WHERE id = $1", eventID)
				if err != nil {
					return err
				}
				// TODO: Insert Outbox event for Waitlist Promoted notification
			} else if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
		}
	}

	return tx.Commit(ctx)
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
