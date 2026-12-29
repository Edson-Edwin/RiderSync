package migrations

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	application "github.com/ridersync/event-service/internal/application/event"
	"github.com/ridersync/event-service/internal/domain/attendee"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/handlers"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/stretchr/testify/require"
)

func checkEventCapacity(t *testing.T, pool *pgxpool.Pool) {
	ctx := context.Background()
	owner := uuid.New()
	events := postgres.NewEventRepository(pool)
	attendees := postgres.NewAttendeeRepository(pool)
	h := handlers.NewEventHandler(application.NewEventService(events))
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set(middleware.UserIDKey, owner) })
	router.POST("/events", h.CreateEvent)
	router.PATCH("/events/:id", h.UpdateEvent)
	router.GET("/events/:id", h.GetEvent)

	call := func(method, path string, body map[string]any, want int) event.Event {
		t.Helper()
		data, err := json.Marshal(body)
		require.NoError(t, err)
		req := httptest.NewRequest(method, path, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		require.Equal(t, want, w.Code, "%s %s: %s", method, data, w.Body)
		if want >= 400 {
			var problem struct{ Field, Error string }
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &problem))
			require.Equal(t, "capacity", problem.Field)
			require.NotEmpty(t, problem.Error)
			return event.Event{}
		}
		var result event.Event
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &result))
		var fields map[string]any
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &fields))
		require.Contains(t, fields, "capacity")
		return result
	}
	body := map[string]any{
		"title": "Breakfast meetup", "description": "Breakfast with the club.", "event_type": "MEETUP",
		"start_at": time.Now().Add(7 * 24 * time.Hour), "location_name": "Cafe", "latitude": 10, "longitude": 76,
	}
	for _, invalid := range []struct {
		value any
		code  int
	}{{0, 422}, {-1, 422}, {2147483648, 422}, {"2", 400}, {1.5, 400}, {false, 400}} {
		body["capacity"] = invalid.value
		call("POST", "/events", body, invalid.code)
	}
	body["capacity"] = nil
	require.Nil(t, call("POST", "/events", body, 201).Capacity)
	delete(body, "capacity")
	require.Nil(t, call("POST", "/events", body, 201).Capacity)
	body["capacity"] = 1
	created := call("POST", "/events", body, 201)
	path := "/events/" + created.ID.String()
	first, middle, last := uuid.New(), owner, uuid.New()
	rsvp := func(user uuid.UUID, want attendee.Status) {
		t.Helper()
		got, err := attendees.RSVPTx(ctx, created.ID, user)
		require.NoError(t, err)
		require.Equal(t, want, got)
	}
	confirmed := uuid.New()
	rsvp(confirmed, attendee.StatusGoing)
	rsvp(confirmed, attendee.StatusGoing)
	rsvp(first, attendee.StatusWaitlisted)
	rsvp(middle, attendee.StatusWaitlisted)
	rsvp(last, attendee.StatusWaitlisted)
	require.NoError(t, attendees.CancelRSVPTx(ctx, created.ID, first))
	rsvp(first, attendee.StatusWaitlisted) // returns to the back of the queue

	for _, invalid := range []any{"", 0.5, true} {
		call("PATCH", path, map[string]any{"capacity": invalid}, 400)
	}
	require.Equal(t, 1, *call("PATCH", path, map[string]any{"title": "Larger venue"}, 200).Capacity)
	expanded := call("PATCH", path, map[string]any{"capacity": 2}, 200)
	require.Equal(t, 2, expanded.AttendeeCount)
	require.True(t, expanded.IsJoined) // owner was the earliest remaining waiter
	require.Equal(t, "GOING", expanded.RSVPStatus)
	call("PATCH", path, map[string]any{"capacity": 1, "title": "Invalid shrink"}, 422)
	saved := call("GET", path, nil, 200)
	require.Equal(t, expanded.Version, saved.Version)
	require.Equal(t, expanded.Title, saved.Title)
	require.Equal(t, 2, *saved.Capacity)
	rider, err := events.FindByID(ctx, created.ID, first)
	require.NoError(t, err)
	require.Equal(t, "WAITLISTED", rider.RSVPStatus)

	unlimited := call("PATCH", path, map[string]any{"capacity": nil}, 200)
	require.Nil(t, unlimited.Capacity)
	require.Equal(t, 4, unlimited.AttendeeCount)
	require.Nil(t, call("GET", path, nil, 200).Capacity)
	call("PATCH", path, map[string]any{"capacity": nil}, 200)
	rsvp(uuid.New(), attendee.StatusGoing)
	var notices []uuid.UUID
	rows, err := pool.Query(ctx, `SELECT (payload->>'user_id')::uuid FROM event_outbox
		WHERE aggregate_id=$1 AND event_type='WAITLIST_PROMOTED'`, created.ID)
	require.NoError(t, err)
	for rows.Next() {
		var user uuid.UUID
		require.NoError(t, rows.Scan(&user))
		notices = append(notices, user)
	}
	rows.Close()
	require.NoError(t, rows.Err())
	require.ElementsMatch(t, []uuid.UUID{first, middle, last}, notices)

	// A numeric increase from an older release can leave free seats and an
	// existing queue. Equal queue timestamps are ordered by user ID.
	legacy := call("POST", "/events", body, 201)
	for _, id := range []uuid.UUID{owner, first, last} {
		_, err := attendees.RSVPTx(ctx, legacy.ID, id)
		require.NoError(t, err)
	}
	_, err = pool.Exec(ctx, "UPDATE event_attendees SET created_at=NOW() WHERE event_id=$1", legacy.ID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, "UPDATE events SET capacity=2 WHERE id=$1", legacy.ID)
	require.NoError(t, err)
	newcomer := uuid.New()
	status, err := attendees.RSVPTx(ctx, legacy.ID, newcomer)
	require.NoError(t, err)
	require.Equal(t, attendee.StatusWaitlisted, status)
	replayed, err := attendees.RSVPTx(ctx, legacy.ID, newcomer)
	require.NoError(t, err)
	require.Equal(t, status, replayed)
	rejected := uuid.New()
	_, err = pool.Exec(ctx, "INSERT INTO event_attendees(event_id,user_id,status) VALUES($1,$2,'REJECTED')", legacy.ID, rejected)
	require.NoError(t, err)
	require.ErrorIs(t, attendees.CancelRSVPTx(ctx, legacy.ID, rejected), attendee.ErrRejectedRegistration)
	_, err = attendees.RSVPTx(ctx, legacy.ID, rejected)
	require.ErrorIs(t, err, attendee.ErrRejectedRegistration)
	earliest := first
	if bytes.Compare(last[:], first[:]) < 0 {
		earliest = last
	}
	nowGoing, err := events.FindByID(ctx, legacy.ID, earliest)
	require.NoError(t, err)
	require.True(t, nowGoing.IsJoined)
	require.Equal(t, 2, nowGoing.AttendeeCount)

	for _, closed := range []map[string]any{
		{"capacity": nil, "is_paid": true, "ticket_price": 150},
		{"capacity": nil, "status": "CANCELLED"},
	} {
		restricted := call("POST", "/events", body, 201)
		for _, id := range []uuid.UUID{first, last} {
			_, err := attendees.RSVPTx(ctx, restricted.ID, id)
			require.NoError(t, err)
		}
		call("PATCH", "/events/"+restricted.ID.String(), closed, 200)
		waiter, err := events.FindByID(ctx, restricted.ID, last)
		require.NoError(t, err)
		require.Equal(t, "WAITLISTED", waiter.RSVPStatus)
		require.Equal(t, 1, waiter.AttendeeCount)
	}

	// Race existing waiters and new signups against a limited expansion, then
	// race another group against the switch to unlimited.
	race := call("POST", "/events", body, 201)
	initial := make([]uuid.UUID, 4)
	for i := range initial {
		initial[i] = uuid.New()
		_, err := attendees.RSVPTx(ctx, race.ID, initial[i])
		require.NoError(t, err)
	}
	// Force the final organizer update to fail after the promotion step. The
	// category foreign key, attendance and outbox share a single transaction.
	bad, err := events.FindByID(ctx, race.ID, owner)
	require.NoError(t, err)
	bad.Capacity = nil
	bad.EventType = "MISSING_CATEGORY"
	require.Error(t, events.Update(ctx, bad))
	rolledBack, err := events.FindByID(ctx, race.ID, initial[1])
	require.NoError(t, err)
	require.Equal(t, 1, *rolledBack.Capacity)
	require.Equal(t, 1, rolledBack.AttendeeCount)
	require.Equal(t, "WAITLISTED", rolledBack.RSVPStatus)
	var outboxCount int
	require.NoError(t, pool.QueryRow(ctx, "SELECT count(*) FROM event_outbox WHERE aggregate_id=$1", race.ID).Scan(&outboxCount))
	require.Zero(t, outboxCount)

	resizeWithSignups := func(capacity *int, wantGoing, wantWaiting int) {
		t.Helper()
		current, err := events.FindByID(ctx, race.ID, owner)
		require.NoError(t, err)
		current.Capacity = capacity
		start := make(chan struct{})
		errs := make(chan error, 9)
		var wg sync.WaitGroup
		wg.Add(9)
		go func() {
			defer wg.Done()
			<-start
			errs <- events.Update(ctx, current)
		}()
		for range 8 {
			go func() {
				defer wg.Done()
				<-start
				_, err := attendees.RSVPTx(ctx, race.ID, uuid.New())
				errs <- err
			}()
		}
		close(start)
		wg.Wait()
		close(errs)
		for err := range errs {
			require.NoError(t, err)
		}
		var going, waiting int
		err = pool.QueryRow(ctx, `SELECT count(*) FILTER (WHERE status='GOING'), count(*) FILTER (WHERE status='WAITLISTED')
			FROM event_attendees WHERE event_id=$1`, race.ID).Scan(&going, &waiting)
		require.NoError(t, err)
		require.Equal(t, wantGoing, going)
		require.Equal(t, wantWaiting, waiting)
		reloaded, err := events.FindByID(ctx, race.ID, owner)
		require.NoError(t, err)
		require.Equal(t, going, reloaded.AttendeeCount)
	}
	limit := 3
	resizeWithSignups(&limit, 3, 9)
	for i, id := range initial {
		rider, err := events.FindByID(ctx, race.ID, id)
		require.NoError(t, err)
		require.Equal(t, i < 3, rider.IsJoined, "original signup %d", i)
	}
	resizeWithSignups(nil, 20, 0)
}
