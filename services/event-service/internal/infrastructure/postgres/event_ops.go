package postgres

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/attendee"
)

const OpsPageSize = 50

var (
	ErrOpsUnavailable = errors.New("event operation unavailable")
	ErrOpsConflict    = errors.New("event or registration changed; refresh before continuing")
	ErrOpsWaitlist    = errors.New("a seat must be available in waitlist order")
)

type EventOps struct{ pool *pgxpool.Pool }

func NewEventOps(pool *pgxpool.Pool) *EventOps { return &EventOps{pool} }

type StaffMember struct {
	UserID   uuid.UUID `json:"user_id"`
	Role     string    `json:"role"`
	Accepted bool      `json:"accepted"`
}
type StaffEvent struct {
	EventID  uuid.UUID `json:"event_id"`
	Title    string    `json:"title"`
	Role     string    `json:"role"`
	Accepted bool      `json:"accepted"`
}

// GuestReference is a way for the host and guest to identify the same RSVP.
// This public label never grants entry; gate credentials use independent random UUIDs.
func GuestReference(event, user uuid.UUID) string {
	var identity [32]byte
	copy(identity[:16], event[:])
	copy(identity[16:], user[:])
	hash := sha256.Sum256(identity[:])
	return fmt.Sprintf("G-%X-%X-%X", hash[:2], hash[2:4], hash[4:6])
}

type EventGuest struct {
	GuestRef  string    `json:"guest_ref"`
	UserID    uuid.UUID `json:"user_id"`
	Status    string    `json:"status"`
	CheckedIn bool      `json:"checked_in"`
}

type eventAccess struct {
	owner       uuid.UUID
	role        string
	invitedRole string
	status      string
	capacity    *int
	confirmed   int
	ended       bool
}

// Every role change and admission write locks the event before touching staff
// or attendee records. Read the staff row after acquiring the event lock.
func (r *EventOps) withEvent(ctx context.Context, event, actor uuid.UUID, write bool, fn func(pgx.Tx, eventAccess) error) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	lock := " FOR SHARE"
	if write {
		lock = " FOR UPDATE"
	}
	var a eventAccess
	err = tx.QueryRow(ctx, `SELECT creator_id,status,capacity,attendee_count,COALESCE(end_at,start_at + interval '24 hours') <= clock_timestamp()
        FROM events WHERE id=$1 AND status<>'DELETED' AND NOT is_paid`+lock, event).Scan(&a.owner, &a.status, &a.capacity, &a.confirmed, &a.ended)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrOpsUnavailable
	}
	if err != nil {
		return err
	}
	if actor == a.owner {
		a.role = "OWNER"
	} else {
		err = tx.QueryRow(ctx, `SELECT CASE WHEN accepted THEN role ELSE 'INVITED' END,CASE WHEN accepted THEN '' ELSE role END FROM event_staff WHERE event_id=$1 AND user_id=$2`, event, actor).Scan(&a.role, &a.invitedRole)
		if errors.Is(err, pgx.ErrNoRows) {
			a.role = "NONE"
		} else if err != nil {
			return err
		}
	}
	if err = fn(tx, a); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

type EventOpsIdentity struct {
	GuestRef    string `json:"guest_ref,omitempty"`
	Role        string `json:"role"`
	InvitedRole string `json:"invited_role,omitempty"`
}

func (r *EventOps) Role(ctx context.Context, event, actor uuid.UUID) (EventOpsIdentity, error) {
	identity := EventOpsIdentity{Role: "NONE"}
	err := r.withEvent(ctx, event, actor, false, func(tx pgx.Tx, a eventAccess) error {
		identity = EventOpsIdentity{Role: a.role, InvitedRole: a.invitedRole}
		var registered bool
		err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM event_attendees WHERE event_id=$1 AND user_id=$2 AND status IN ('GOING','WAITLISTED'))", event, actor).Scan(&registered)
		if registered {
			identity.GuestRef = GuestReference(event, actor)
		}
		return err
	})
	if errors.Is(err, ErrOpsUnavailable) {
		return identity, nil
	}
	return identity, err
}

func (r *EventOps) StaffEvents(ctx context.Context, actor uuid.UUID, page int) ([]StaffEvent, error) {
	rows, err := r.pool.Query(ctx, `SELECT e.id,e.title,CASE WHEN e.creator_id=$1 THEN 'OWNER' ELSE s.role END,
        CASE WHEN e.creator_id=$1 THEN true ELSE s.accepted END
        FROM events e LEFT JOIN event_staff s ON s.event_id=e.id AND s.user_id=$1
        WHERE (e.creator_id=$1 OR s.user_id IS NOT NULL) AND NOT e.is_paid AND e.status<>'DELETED'
        ORDER BY e.start_at DESC,e.id LIMIT $2 OFFSET $3`, actor, OpsPageSize+1, page*OpsPageSize)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[StaffEvent])
}

func (r *EventOps) Staff(ctx context.Context, event, actor uuid.UUID, page int) (out []StaffMember, err error) {
	err = r.withEvent(ctx, event, actor, false, func(tx pgx.Tx, a eventAccess) error {
		if a.role != "OWNER" {
			return ErrOpsUnavailable
		}
		rows, err := tx.Query(ctx, `SELECT user_id,role,accepted FROM event_staff WHERE event_id=$1 ORDER BY user_id LIMIT $2 OFFSET $3`, event, OpsPageSize+1, page*OpsPageSize)
		if err != nil {
			return err
		}
		out, err = pgx.CollectRows(rows, pgx.RowToStructByPos[StaffMember])
		return err
	})
	return
}

func (r *EventOps) SetStaff(ctx context.Context, event, actor, target uuid.UUID, role string) error {
	return r.withEvent(ctx, event, actor, true, func(tx pgx.Tx, a eventAccess) error {
		if a.role != "OWNER" {
			return ErrOpsUnavailable
		}
		if target == actor || target == uuid.Nil || (role != "COHOST" && role != "CHECK_IN") {
			return ErrOpsConflict
		}
		if a.status == "CANCELLED" || a.status == "COMPLETED" || a.ended {
			return ErrOpsConflict
		}
		_, err := tx.Exec(ctx, `INSERT INTO event_staff(event_id,user_id,role) VALUES($1,$2,$3)
            ON CONFLICT(event_id,user_id) DO UPDATE SET role=excluded.role,accepted=false
            WHERE event_staff.role<>excluded.role`, event, target, role)
		var dbErr *pgconn.PgError
		if errors.As(err, &dbErr) && dbErr.Code == "23503" {
			return ErrOpsUnavailable
		}
		return err
	})
}

func (r *EventOps) RemoveStaff(ctx context.Context, event, actor, target uuid.UUID) error {
	return r.withEvent(ctx, event, actor, true, func(tx pgx.Tx, a eventAccess) error {
		if a.role != "OWNER" {
			return ErrOpsUnavailable
		}
		_, err := tx.Exec(ctx, "DELETE FROM event_staff WHERE event_id=$1 AND user_id=$2", event, target)
		return err
	})
}

func (r *EventOps) Accept(ctx context.Context, event, actor uuid.UUID, reviewedRole string) error {
	return r.withEvent(ctx, event, actor, true, func(tx pgx.Tx, a eventAccess) error {
		if a.role == "NONE" || a.role == "OWNER" {
			return ErrOpsUnavailable
		}
		if a.status == "CANCELLED" || a.status == "COMPLETED" || a.ended {
			return ErrOpsConflict
		}
		if (a.role == "INVITED" && a.invitedRole != reviewedRole) || (a.role != "INVITED" && a.role != reviewedRole) {
			return ErrOpsConflict
		}
		_, err := tx.Exec(ctx, "UPDATE event_staff SET accepted=true WHERE event_id=$1 AND user_id=$2", event, actor)
		return err
	})
}

func (r *EventOps) Guests(ctx context.Context, event, actor uuid.UUID, page int, export bool) (out []EventGuest, err error) {
	err = r.withEvent(ctx, event, actor, false, func(tx pgx.Tx, a eventAccess) error {
		if a.role != "OWNER" && (export || a.role != "COHOST") {
			return ErrOpsUnavailable
		}
		rows, err := tx.Query(ctx, `SELECT user_id,status,admitted_at IS NOT NULL FROM event_attendees
            WHERE event_id=$1 ORDER BY created_at,user_id LIMIT $2 OFFSET $3`, event, OpsPageSize+1, page*OpsPageSize)
		if err != nil {
			return err
		}
		out, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (EventGuest, error) {
			var guest EventGuest
			err := row.Scan(&guest.UserID, &guest.Status, &guest.CheckedIn)
			guest.GuestRef = GuestReference(event, guest.UserID)
			return guest, err
		})
		return err
	})
	return
}

func (r *EventOps) Moderate(ctx context.Context, event, actor, guest uuid.UUID, approve bool) error {
	return r.withEvent(ctx, event, actor, true, func(tx pgx.Tx, a eventAccess) error {
		if a.role != "OWNER" && a.role != "COHOST" {
			return ErrOpsUnavailable
		}
		var status string
		var admitted bool
		err := tx.QueryRow(ctx, "SELECT status,admitted_at IS NOT NULL FROM event_attendees WHERE event_id=$1 AND user_id=$2 FOR UPDATE", event, guest).Scan(&status, &admitted)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrOpsUnavailable
		}
		if err != nil {
			return err
		}
		if (approve && status == "GOING") || (!approve && (status == "CANCELLED" || status == "REJECTED")) {
			return nil
		}
		if admitted || a.ended || (a.status != "PUBLISHED" && a.status != "ONGOING") {
			return ErrOpsConflict
		}
		if approve {
			if status != "WAITLISTED" {
				return ErrOpsConflict
			}
		} else {
			if status != "GOING" && status != "WAITLISTED" {
				return ErrOpsConflict
			}
			next := attendee.StatusCancelled
			if status == string(attendee.StatusWaitlisted) {
				next = attendee.StatusRejected
			}
			_, err = tx.Exec(ctx, "UPDATE event_attendees SET status=$3,updated_at=statement_timestamp() WHERE event_id=$1 AND user_id=$2", event, guest, next)
			if err != nil {
				return err
			}
			if status == "WAITLISTED" {
				return nil
			}
			a.confirmed--
		}
		promoted, err := promoteWaitlist(ctx, tx, event, a.capacity, a.confirmed)
		if err != nil {
			return err
		}
		if approve {
			err = tx.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id=$1 AND user_id=$2", event, guest).Scan(&status)
			if err != nil {
				return err
			}
			if status != "GOING" {
				return ErrOpsWaitlist
			}
		}
		_, err = tx.Exec(ctx, "UPDATE events SET attendee_count=$2,updated_at=statement_timestamp() WHERE id=$1", event, a.confirmed+promoted)
		return err
	})
}
