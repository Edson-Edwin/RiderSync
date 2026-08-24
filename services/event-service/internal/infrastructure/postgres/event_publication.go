package postgres

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"

	"github.com/ridersync/event-service/internal/domain/event"
)

// CreateOnce claims the organizer/key and publishes the event in a single
// transaction. A concurrent INSERT waits for the winner to commit or roll back.
func (r *eventRepository) CreateOnce(ctx context.Context, p event.Publication, build event.BuildDraft) (*event.Event, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", event.ErrPublicationUnavailable, err)
	}
	defer tx.Rollback(ctx)

	claim, err := tx.Exec(ctx, `INSERT INTO event_publication_requests(creator_id, request_key, fingerprint)
        VALUES ($1,$2,$3) ON CONFLICT (creator_id, request_key) DO NOTHING`, p.OrganizerID, p.Key, p.Fingerprint[:])
	if err != nil {
		return nil, fmt.Errorf("%w: %w", event.ErrPublicationUnavailable, err)
	}

	if claim.RowsAffected() == 0 {
		var fingerprint, response []byte
		err := tx.QueryRow(ctx, `SELECT fingerprint, response FROM event_publication_requests
            WHERE creator_id=$1 AND request_key=$2`, p.OrganizerID, p.Key).Scan(&fingerprint, &response)
		if err != nil {
			return nil, fmt.Errorf("%w: %w", event.ErrPublicationUnavailable, err)
		}
		if !bytes.Equal(fingerprint, p.Fingerprint[:]) {
			return nil, event.ErrPublicationConflict
		}
		if response == nil {
			return nil, event.ErrPublicationDeleted
		}
		var original event.Event
		if err := json.Unmarshal(response, &original); err != nil {
			return nil, fmt.Errorf("%w: %w", event.ErrPublicationUnavailable, err)
		}
		return &original, nil
	}

	e, err := build()
	if err != nil {
		return nil, err
	}
	if err := insertEvent(ctx, tx, e); err != nil {
		return nil, fmt.Errorf("%w: %w", event.ErrPublicationUnavailable, err)
	}
	_, err = tx.Exec(ctx, `UPDATE event_publication_requests SET event_id=$3, response=$4
        WHERE creator_id=$1 AND request_key=$2`, p.OrganizerID, p.Key, e.ID, e)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", event.ErrPublicationUnavailable, err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("%w: %w", event.ErrPublicationUnavailable, err)
	}
	return e, nil
}
