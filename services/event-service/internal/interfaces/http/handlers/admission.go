package handlers

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

const passPrefix = "RS1-"

func AdmissionRoutes(protected *gin.RouterGroup, db *pgxpool.Pool) {
	handler := admissionDesk{db: db}
	protected.GET("/:id/ops/pass", handler.pass)
	protected.POST("/:id/ops/check-in", handler.checkIn)
}

type admissionDesk struct{ db *pgxpool.Pool }

func admissionError(c *gin.Context, code int, message string) {
	c.JSON(code, gin.H{"error": message})
}

func admissionIdentity(c *gin.Context) (uuid.UUID, uuid.UUID, bool) {
	c.Header("Cache-Control", "private, no-store")
	actor := middleware.GetAuthenticatedUserID(c)
	if actor == uuid.Nil {
		admissionError(c, http.StatusUnauthorized, "Sign in to continue.")
		return uuid.Nil, uuid.Nil, false
	}
	event, err := uuid.Parse(c.Param("id"))
	if err != nil || event == uuid.Nil {
		admissionError(c, http.StatusBadRequest, "Invalid event reference.")
		return uuid.Nil, uuid.Nil, false
	}
	return event, actor, true
}

// An event with an explicit end time closes then. For a dated event without
// an end time, accept scans through the following 24 hours from its start.
const activeAdmissionEvent = "NOT COALESCE(is_paid,false) AND status IN ('PUBLISHED','ONGOING') AND (status='ONGOING' OR start_at <= clock_timestamp() + interval '2 hours') AND clock_timestamp() < COALESCE(end_at,start_at + interval '24 hours')"

func (desk admissionDesk) pass(c *gin.Context) {
	event, actor, ok := admissionIdentity(c)
	if !ok {
		return
	}
	var code uuid.UUID
	err := desk.db.QueryRow(c.Request.Context(), `
        UPDATE event_attendees a SET gate_code=COALESCE(a.gate_code,gen_random_uuid())
        FROM events e WHERE e.id=$1 AND a.event_id=e.id AND a.user_id=$2 AND a.status='GOING'
        AND NOT COALESCE(e.is_paid,false) AND e.status IN ('PUBLISHED','ONGOING')
        AND clock_timestamp() < COALESCE(e.end_at,e.start_at + interval '24 hours') RETURNING a.gate_code`, event, actor).Scan(&code)
	if errors.Is(err, pgx.ErrNoRows) {
		admissionError(c, 404, "No active entry pass for this event.")
		return
	}
	if err != nil {
		admissionError(c, 503, "Entry pass temporarily unavailable.")
		return
	}
	c.JSON(200, gin.H{"code": passPrefix + code.String(), "guest_ref": postgres.GuestReference(event, actor)})
}

func (desk admissionDesk) checkIn(c *gin.Context) {
	event, actor, ok := admissionIdentity(c)
	if !ok {
		return
	}
	var input struct {
		Code    string    `json:"code"`
		Attempt uuid.UUID `json:"attempt_id"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	if c.ShouldBindJSON(&input) != nil || input.Attempt == uuid.Nil {
		admissionError(c, 400, "Enter a pass and a valid scan attempt.")
		return
	}
	raw := strings.TrimSpace(input.Code)
	code, err := uuid.Parse(strings.TrimPrefix(raw, passPrefix))
	if err != nil || code == uuid.Nil || raw != passPrefix+code.String() {
		admissionError(c, 422, "Invalid event pass.")
		return
	}
	ctx := c.Request.Context()
	tx, err := desk.db.Begin(ctx)
	if err != nil {
		admissionError(c, 503, "Entry unconfirmed. Retry the same pass.")
		return
	}
	defer tx.Rollback(ctx)
	// Staff changes, RSVP changes and gate scans all lock the event first.
	var owner uuid.UUID
	err = tx.QueryRow(ctx, "SELECT creator_id FROM events WHERE id=$1 AND "+activeAdmissionEvent+" FOR UPDATE", event).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		admissionError(c, 404, "Gate unavailable.")
		return
	}
	if err != nil {
		admissionError(c, 503, "Entry unconfirmed. Retry the same pass.")
		return
	}
	if owner != actor {
		var allowed bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM event_staff WHERE event_id=$1 AND user_id=$2 AND accepted AND role IN ('COHOST','CHECK_IN'))`, event, actor).Scan(&allowed)
		if err != nil {
			admissionError(c, 503, "Entry unconfirmed. Retry the same pass.")
			return
		}
		if !allowed {
			admissionError(c, 404, "Gate unavailable.")
			return
		}
	}
	var user uuid.UUID
	var previousAttempt, previousStaff *uuid.UUID
	err = tx.QueryRow(ctx, `SELECT user_id,admission_attempt,admitted_by FROM event_attendees
        WHERE event_id=$1 AND gate_code=$2 AND status='GOING' FOR UPDATE`, event, code).Scan(&user, &previousAttempt, &previousStaff)
	if errors.Is(err, pgx.ErrNoRows) {
		admissionError(c, 422, "This pass is invalid for this event.")
		return
	}
	if err != nil {
		admissionError(c, 503, "Entry unconfirmed. Retry the same pass.")
		return
	}
	if previousAttempt != nil {
		status := "ALREADY_ADMITTED"
		if previousStaff != nil && *previousStaff == actor && *previousAttempt == input.Attempt {
			status = "ADMITTED"
		}
		c.JSON(200, gin.H{"status": status})
		return
	}
	var reused bool
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM event_attendees WHERE event_id=$1 AND admission_attempt=$2)", event, input.Attempt).Scan(&reused)
	if err != nil {
		admissionError(c, 503, "Entry unconfirmed. Retry the same pass.")
		return
	}
	if reused {
		admissionError(c, 409, "This scan attempt was already used for another pass.")
		return
	}
	_, err = tx.Exec(ctx, `UPDATE event_attendees SET admitted_at=clock_timestamp(),admitted_by=$3,admission_attempt=$4 WHERE event_id=$1 AND user_id=$2`, event, user, actor, input.Attempt)
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		admissionError(c, 503, "Entry unconfirmed. Retry the same pass.")
		return
	}
	c.JSON(200, gin.H{"status": "ADMITTED"})
}
