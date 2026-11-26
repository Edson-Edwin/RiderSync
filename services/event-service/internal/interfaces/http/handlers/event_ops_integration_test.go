package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"github.com/ridersync/platform/session/testsession"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/application/attendee"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/stretchr/testify/require"
)

func TestEventOpsStaffAndGuestsPostgres(t *testing.T) {
	testsession.Serve(t)
	address := os.Getenv("EVENT_OPS_TEST_DATABASE_URL")
	if address == "" {
		t.Skip("set EVENT_OPS_TEST_DATABASE_URL to run event guest and staff checks")
	}
	ctx := context.Background()
	outer, err := pgxpool.New(ctx, address)
	require.NoError(t, err)
	defer outer.Close()
	schema := pgx.Identifier{"ops_" + uuid.NewString()[:8]}.Sanitize()
	_, err = outer.Exec(ctx, "CREATE SCHEMA "+schema)
	require.NoError(t, err)
	defer outer.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	cfg, err := pgxpool.ParseConfig(address)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["search_path"] = schema + ",public"
	cfg.MaxConns = 2
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	require.NoError(t, err)
	defer db.Close()
	exec := func(sql string, args ...any) {
		t.Helper()
		_, err := db.Exec(ctx, sql, args...)
		require.NoError(t, err)
	}
	exec(`CREATE TABLE events(id uuid PRIMARY KEY,creator_id uuid NOT NULL,title text NOT NULL,status text NOT NULL,is_paid boolean NOT NULL,
       visibility text NOT NULL DEFAULT 'PUBLIC',start_at timestamptz NOT NULL DEFAULT now(),end_at timestamptz,capacity int,attendee_count int NOT NULL DEFAULT 0,updated_at timestamptz DEFAULT now(),venue_changed_at timestamptz);
       CREATE TABLE event_attendees(event_id uuid REFERENCES events(id),user_id uuid NOT NULL,status text NOT NULL,created_at timestamptz,updated_at timestamptz,PRIMARY KEY(event_id,user_id));
       CREATE TABLE event_outbox(aggregate_type text,aggregate_id uuid,event_type text,payload jsonb);`)
	for _, name := range []string{"008_event_staff.up.sql", "009_event_admissions.up.sql", "010_operational_notices.up.sql", "012_waitlist_rejection_notice.up.sql"} {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", name))
		require.NoError(t, err)
		exec(string(data))
	}
	event, paid, owner, staff, confirmed, first, last := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	exec("INSERT INTO events(id,creator_id,title,status,is_paid,capacity,attendee_count,start_at) VALUES($1,$3,'Private day','PUBLISHED',false,1,1,now()+interval '1 day'),($2,$3,'Paid day','PUBLISHED',true,1,0,now()+interval '1 day')", event, paid, owner)
	exec(`INSERT INTO event_attendees(event_id,user_id,status,created_at) VALUES ($1,$2,'GOING',now()-interval '3 hours'),
    ($1,$3,'WAITLISTED',now()-interval '2 hours'),($1,$4,'WAITLISTED',now()-interval '1 hour')`, event, confirmed, first, last)
	secret := "local-only-signed-test-JWT-longer-than-32-bytes"
	t.Setenv("JWT_SECRET", secret)
	router := gin.New()
	group := router.Group("/events", middleware.AuthRequired())
	EventOpsRoutes(group, db)
	rsvp := NewRSVPHandler(attendee.NewRSVPService(postgres.NewAttendeeRepository(db)))
	group.POST("/:id/rsvp", rsvp.RSVP)
	group.DELETE("/:id/rsvp", rsvp.CancelRSVP)
	path := "/events/" + event.String() + "/ops/"
	call := func(method, endpoint string, actor uuid.UUID, form any, want int) map[string]any {
		t.Helper()
		payload, err := json.Marshal(form)
		require.NoError(t, err)
		req := httptest.NewRequest(method, endpoint, bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		if actor != uuid.Nil {
			token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"sub": actor.String(), "exp": time.Now().Add(time.Hour).Unix()}).SignedString([]byte(secret))
			require.NoError(t, err)
			req.Header.Set("Authorization", "Bearer "+token)
		}
		reply := httptest.NewRecorder()
		router.ServeHTTP(reply, req)
		require.Equal(t, want, reply.Code, "%s %s: %s", method, endpoint, reply.Body.String())
		var response map[string]any
		if reply.Body.Len() > 0 {
			require.NoError(t, json.Unmarshal(reply.Body.Bytes(), &response))
		}
		if want == 200 {
			require.Contains(t, reply.Header().Get("Cache-Control"), "no-store")
		}
		return response
	}
	call("GET", path+"guests", uuid.Nil, nil, 401)
	call("GET", path+"guests", first, nil, 404)
	require.Empty(t, call("GET", "/events/me/staff", first, nil, 200)["events"])
	staffRoute := path + "staff/" + staff.String()
	cohost := map[string]string{"role": "COHOST"}
	gate := map[string]string{"role": "CHECK_IN"}
	call("PUT", staffRoute, owner, gate, 204)
	require.Equal(t, "CHECK_IN", call("GET", path+"me", staff, nil, 200)["invited_role"])
	require.Len(t, call("GET", "/events/me/staff", staff, nil, 200)["events"], 1)
	call("GET", path+"guests", staff, nil, 404)
	call("PUT", staffRoute, owner, cohost, 204)
	call("POST", path+"accept", staff, gate, 409)
	call("POST", path+"accept", staff, cohost, 204)
	call("PUT", staffRoute, owner, cohost, 204)
	call("GET", path+"export", staff, nil, 404)
	call("GET", path+"staff", staff, nil, 404)
	guests := call("GET", path+"guests", staff, nil, 200)["guests"].([]any)
	require.Len(t, guests, 3)
	require.Len(t, guests[0].(map[string]any), 4)
	ownRef := call("GET", path+"me", first, nil, 200)["guest_ref"]
	require.Regexp(t, "^G-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$", ownRef)
	require.Equal(t, ownRef, guests[1].(map[string]any)["guest_ref"])
	require.NotEqual(t, ownRef, guests[0].(map[string]any)["guest_ref"])
	require.Equal(t, confirmed.String(), guests[0].(map[string]any)["user_id"])
	call("POST", path+"guests/"+last.String()+"/approve", staff, nil, 409)
	call("POST", path+"guests/"+confirmed.String()+"/cancel", staff, nil, 204)
	call("POST", path+"guests/"+confirmed.String()+"/cancel", staff, nil, 204)
	after := call("GET", path+"export", owner, nil, 200)["guests"].([]any)
	require.Len(t, after[1].(map[string]any), 3)
	require.NotContains(t, after[1].(map[string]any), "user_id")
	require.Equal(t, ownRef, after[1].(map[string]any)["guest_ref"])
	require.Equal(t, "GOING", after[1].(map[string]any)["status"])
	require.Equal(t, "WAITLISTED", after[2].(map[string]any)["status"])
	var count, promoted int
	require.NoError(t, db.QueryRow(ctx, "SELECT attendee_count FROM events WHERE id=$1", event).Scan(&count))
	require.Equal(t, 1, count)
	require.NoError(t, db.QueryRow(ctx, "SELECT count(*) FROM event_outbox WHERE event_type='WAITLIST_PROMOTED'").Scan(&promoted))
	require.Equal(t, 1, promoted)
	rsvpPath := "/events/" + event.String() + "/rsvp"
	require.Equal(t, "GOING", call("POST", rsvpPath, first, nil, 200)["status"])
	require.Equal(t, "WAITLISTED", call("POST", rsvpPath, last, nil, 200)["status"])
	selfCancel := uuid.New()
	require.Equal(t, "WAITLISTED", call("POST", rsvpPath, selfCancel, nil, 200)["status"])
	require.Equal(t, "WAITLISTED", call("POST", rsvpPath, selfCancel, nil, 200)["status"])
	require.Equal(t, "CANCELLED", call("DELETE", rsvpPath, selfCancel, nil, 200)["status"])
	require.Equal(t, "CANCELLED", call("DELETE", rsvpPath, selfCancel, nil, 200)["status"])
	var cancelNotices int
	require.NoError(t, db.QueryRow(ctx, `SELECT count(*) FROM operational_outbox
		WHERE recipient_id=$1 AND payload->>'kind'='EVENT_REGISTRATION_ENDED'`, selfCancel).Scan(&cancelNotices))
	require.Equal(t, 1, cancelNotices)

	call("POST", path+"guests/"+last.String()+"/cancel", staff, nil, 204)
	call("POST", path+"guests/"+last.String()+"/cancel", staff, nil, 204)
	require.Equal(t, "REJECTED", call("POST", rsvpPath, last, nil, 409)["status"])
	call("DELETE", rsvpPath, last, nil, 409)
	var kept string
	require.NoError(t, db.QueryRow(ctx, "SELECT status FROM event_attendees WHERE event_id=$1 AND user_id=$2", event, last).Scan(&kept))
	require.Equal(t, "REJECTED", kept)
	var rejectionNotices int
	require.NoError(t, db.QueryRow(ctx, `SELECT count(*) FROM operational_outbox
		WHERE recipient_id=$1 AND payload->>'kind'='EVENT_REGISTRATION_ENDED'`, last).Scan(&rejectionNotices))
	require.Equal(t, 1, rejectionNotices)
	require.NoError(t, db.QueryRow(ctx, `SELECT count(*) FROM operational_outbox
		WHERE recipient_id=$1 AND payload->>'kind'='EVENT_PROMOTED'`, first).Scan(&promoted))
	require.Equal(t, 1, promoted)
	exec("UPDATE event_attendees SET admitted_at=now(),admitted_by=$2,admission_attempt=$3 WHERE event_id=$1 AND user_id=$4", event, owner, uuid.New(), first)
	require.Equal(t, "A checked-in RSVP cannot be cancelled.", call("DELETE", "/events/"+event.String()+"/rsvp", first, nil, 409)["error"])
	call("POST", path+"guests/"+first.String()+"/cancel", staff, nil, 409)
	call("PUT", staffRoute, owner, gate, 204)
	call("GET", path+"guests", staff, nil, 404)
	call("POST", path+"accept", staff, gate, 204)
	call("GET", path+"guests", staff, nil, 404)
	call("DELETE", staffRoute, owner, nil, 204)
	require.Empty(t, call("GET", "/events/me/staff", staff, nil, 200)["events"])
	call("GET", "/events/"+paid.String()+"/ops/export", owner, nil, 404)
	require.Equal(t, "NONE", call("GET", "/events/"+paid.String()+"/ops/me", owner, nil, 200)["role"])
	// Real concurrent attempts at one free seat must produce one confirmed
	// booking and one waiting registration. The same repository handles RSVP.
	oneSeat := uuid.New()
	exec("INSERT INTO events(id,creator_id,title,status,is_paid,capacity,start_at) VALUES($1,$2,'One seat','PUBLISHED',false,1,now()+interval '1 day')", oneSeat, owner)
	repository := postgres.NewAttendeeRepository(db)
	type result struct {
		status string
		err    error
	}
	begin := make(chan struct{})
	results := make(chan result, 2)
	for range 2 {
		go func() {
			<-begin
			status, err := repository.RSVPTx(ctx, oneSeat, uuid.New())
			results <- result{string(status), err}
		}()
	}
	close(begin)
	counted := map[string]int{}
	for range 2 {
		got := <-results
		require.NoError(t, got.err)
		counted[got.status]++
	}
	require.Equal(t, map[string]int{"GOING": 1, "WAITLISTED": 1}, counted)

}
