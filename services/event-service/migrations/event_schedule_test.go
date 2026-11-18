package migrations

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	application "github.com/ridersync/event-service/internal/application/event"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/handlers"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/stretchr/testify/require"
)

func checkEventSchedule(t *testing.T, pool *pgxpool.Pool) {
	ctx := context.Background()
	owner := uuid.New()
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set(middleware.UserIDKey, owner) })
	h := handlers.NewEventHandler(application.NewEventService(postgres.NewEventRepository(pool)))
	router.POST("/events", h.CreateEvent)
	router.PATCH("/events/:id", h.UpdateEvent)
	router.GET("/events/:id", h.GetEvent)

	request := func(method, path string, body map[string]any, want int, field string) event.Event {
		t.Helper()
		data, err := json.Marshal(body)
		require.NoError(t, err)
		req := httptest.NewRequest(method, path, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		require.Equal(t, want, w.Code, "%s %s: %s", method, data, w.Body)
		if field != "" {
			var problem struct{ Field, Error string }
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &problem))
			require.Equal(t, field, problem.Field)
			require.NotEmpty(t, problem.Error)
			return event.Event{}
		}
		var saved event.Event
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &saved))
		return saved
	}

	// 00:15 India time belongs to the previous calendar day in UTC.
	date := time.Now().UTC().AddDate(0, 0, 7).Format(time.DateOnly)
	startIndia := date + "T00:15:00.123456789+05:30"
	start, err := time.Parse(time.RFC3339, startIndia)
	require.NoError(t, err)
	start = start.UTC().Truncate(time.Microsecond)
	end := start.Add(time.Hour)
	body := map[string]any{
		"title": "Sunrise field test", "description": "Depart before sunrise", "event_type": "MEETUP",
		"location_name": "Rider cafe", "latitude": 10, "longitude": 76, "start_at": startIndia,
	}
	for _, field := range []string{"start_at", "end_at"} {
		for _, invalid := range []any{"", true, "2027-02-30T10:00:00Z", date, date + "T01:00:00", date + "T01:00:00+24:00"} {
			body[field] = invalid
			request("POST", "/events", body, 400, field)
		}
		body["start_at"] = startIndia
	}
	delete(body, "end_at")
	body["start_at"] = nil
	request("POST", "/events", body, 400, "start_at")
	delete(body, "start_at")
	request("POST", "/events", body, 400, "start_at")
	body["start_at"] = startIndia
	for _, tooEarly := range []time.Time{start.Add(-time.Microsecond), start, start.Add(999 * time.Nanosecond)} {
		body["end_at"] = tooEarly
		request("POST", "/events", body, 422, "end_at")
	}
	var count int
	require.NoError(t, pool.QueryRow(ctx, "SELECT count(*) FROM events WHERE creator_id=$1", owner).Scan(&count))
	require.Zero(t, count)
	body["end_at"] = end
	created := request("POST", "/events", body, 201, "")
	require.True(t, start.Equal(created.StartAt))
	require.True(t, end.Equal(*created.EndAt))
	path := "/events/" + created.ID.String()
	future := start.Add(2 * time.Hour)
	past := time.Now().UTC().Add(-24 * time.Hour).Truncate(time.Second)
	oldStart := past.Add(-time.Hour)

	patch := func(fields map[string]any, want int, field string) event.Event {
		t.Helper()
		return request("PATCH", path, fields, want, field)
	}
	for _, field := range []string{"start_at", "end_at"} {
		patch(map[string]any{"title": "Bad schedule edit", field: "invalid"}, 400, field)
		patch(map[string]any{field: date + "T23:30:00"}, 400, field)
		patch(map[string]any{field: 5}, 400, field)
	}
	patch(map[string]any{"start_at": nil}, 400, "start_at")
	patch(map[string]any{"start_at": past}, 422, "start_at")
	patch(map[string]any{"start_at": end}, 422, "end_at")
	patch(map[string]any{"end_at": start}, 422, "end_at")
	unchanged := request("GET", path, nil, 200, "")
	require.Equal(t, created.Version, unchanged.Version)
	require.Equal(t, created.Title, unchanged.Title)
	require.True(t, start.Equal(unchanged.StartAt))
	require.True(t, end.Equal(*unchanged.EndAt))
	require.Nil(t, patch(map[string]any{"start_at": future, "end_at": nil}, 200, "").EndAt)

	seed := func(status event.Status, start, end time.Time) {
		t.Helper()
		_, err := pool.Exec(ctx, "UPDATE events SET status=$2, start_at=$3, end_at=$4 WHERE id=$1", created.ID, status, start, end)
		require.NoError(t, err)
	}

	seed(event.StatusDraft, oldStart, past)
	patch(map[string]any{"status": "PUBLISHED"}, 422, "start_at")
	patch(map[string]any{"title": "Correct old draft"}, 200, "")
	patch(map[string]any{"start_at": start, "end_at": end, "status": "PUBLISHED"}, 200, "")
	patch(map[string]any{"status": "COMPLETED", "start_at": oldStart, "end_at": past}, 422, "start_at")
	for _, status := range []event.Status{event.StatusPublished, event.StatusOngoing} {
		seed(status, oldStart, past)
		patch(map[string]any{"start_at": oldStart, "title": "Updated details"}, 200, "")
		patch(map[string]any{"start_at": oldStart.Add(-time.Hour)}, 422, "start_at")
		patch(map[string]any{"end_at": past.Add(time.Minute)}, 422, "end_at")
		patch(map[string]any{"end_at": future}, 200, "")
		patch(map[string]any{"end_at": nil}, 200, "")
	}
	patch(map[string]any{"status": "COMPLETED", "end_at": past}, 200, "")
	patch(map[string]any{"start_at": past.Add(-2 * time.Hour), "end_at": past}, 200, "")
	patch(map[string]any{"end_at": future}, 422, "end_at")
	patch(map[string]any{"status": "PUBLISHED"}, 422, "status")
	patch(map[string]any{"status": ""}, 422, "status")
	seed(event.StatusCancelled, start, end)
	patch(map[string]any{"status": "COMPLETED"}, 422, "status")
	patch(map[string]any{"start_at": start, "end_at": end, "title": "Cancelled breakfast"}, 200, "")
	patch(map[string]any{"end_at": nil}, 422, "end_at")
	patch(map[string]any{"status": "PUBLISHED"}, 422, "status")
	patch(map[string]any{"start_at": start.Add(-time.Minute)}, 422, "start_at")
}
