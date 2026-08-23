package migrations

import (
	"bytes"
	"context"
	"encoding/json"
	"maps"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	application "github.com/ridersync/event-service/internal/application/event"
	domain "github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/handlers"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/stretchr/testify/require"
)

func checkEventDetails(t *testing.T, pool *pgxpool.Pool) {
	owner := uuid.New()
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set(middleware.UserIDKey, owner) })
	h := handlers.NewEventHandler(application.NewEventService(postgres.NewEventRepository(pool)))
	router.POST("/events", h.CreateEvent)
	router.PATCH("/events/:id", h.UpdateEvent)
	router.GET("/events/:id", h.GetEvent)

	call := func(method, path string, body map[string]any, want int) []byte {
		t.Helper()
		data, err := json.Marshal(body)
		require.NoError(t, err)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(method, path, bytes.NewReader(data)))
		require.Equal(t, want, w.Code, "%s %s returned %s", method, data, w.Body)
		return w.Body.Bytes()
	}
	read := func(data []byte) domain.Event {
		t.Helper()
		var saved domain.Event
		require.NoError(t, json.Unmarshal(data, &saved))
		return saved
	}
	valid := map[string]any{
		"title": "　🚲🚲🚲　", "description": "\u0085 Breakfast with the club. \u00A0",
		"location_name": "　Club cafe　", "latitude": 0, "longitude": 0,
		"start_at": time.Now().UTC().Add(24 * time.Hour), "event_type": "MEETUP",
	}
	created := read(call("POST", "/events", valid, 201))
	require.Equal(t, "🚲🚲🚲", created.Title)
	require.Equal(t, "Breakfast with the club.", created.Description)
	require.Equal(t, domain.Location{LocationName: "Club cafe"}, created.Location)
	path := "/events/" + created.ID.String()
	checkField := func(response []byte, field string) {
		t.Helper()
		var problem struct{ Field, Error string }
		require.NoError(t, json.Unmarshal(response, &problem))
		require.Equal(t, field, problem.Field)
		require.NotEmpty(t, problem.Error)
	}
	for _, field := range []string{"title", "description", "location_name", "latitude", "longitude"} {
		body := maps.Clone(valid)
		delete(body, field)
		checkField(call("POST", "/events", body, 400), field)
	}
	for _, bad := range []struct {
		field  string
		value  any
		status int
	}{
		{"title", nil, 400}, {"title", 3, 400}, {"title", "　\t　", 422},
		{"title", "　🚲🚲　", 422}, {"title", strings.Repeat("🚲", 201), 422},
		{"description", nil, 400}, {"description", "\t　\u0085", 422}, {"description", " 123456789 ", 422},
		{"location_name", false, 400}, {"location_name", "　\t ", 400}, {"location_name", strings.Repeat("🚲", 256), 400},
		{"latitude", nil, 400}, {"latitude", "0", 400}, {"latitude", json.RawMessage("1e500"), 400},
		{"latitude", 90.01, 422}, {"longitude", -180.01, 422}, {"longitude", nil, 400},
	} {
		body := maps.Clone(valid)
		body[bad.field] = bad.value
		checkField(call("POST", "/events", body, bad.status), bad.field)
		patch := map[string]any{"title": "Must roll back", "latitude": 0, "longitude": 0}
		patch[bad.field] = bad.value
		checkField(call("PATCH", path, patch, bad.status), bad.field)
	}
	checkField(call("PATCH", path, map[string]any{"location_name": "Other cafe"}, 400), "latitude")
	checkField(call("PATCH", path, map[string]any{"latitude": 0}, 400), "longitude")
	unchanged := read(call("GET", path, nil, 200))
	require.Equal(t, created.Version, unchanged.Version)
	require.Equal(t, created.Title, unchanged.Title)
	require.Equal(t, created.Location, unchanged.Location)
	var count int
	require.NoError(t, pool.QueryRow(context.Background(), "SELECT count(*) FROM events WHERE creator_id=$1", owner).Scan(&count))
	require.Equal(t, 1, count)

	title, venue := strings.Repeat("🚲", 200), strings.Repeat("📍", 255)
	patch := map[string]any{"title": " " + title + " ", "description": "  1234567890  ", "location_name": " " + venue + " ", "latitude": 90, "longitude": 0}
	updated := read(call("PATCH", path, patch, 200))
	require.Equal(t, title, updated.Title)
	require.Equal(t, "1234567890", updated.Description)
	require.Equal(t, venue, updated.Location.LocationName)
	require.Equal(t, 90.0, updated.Location.Latitude)
	require.Zero(t, updated.Location.Longitude)
	for _, pin := range [][2]float64{{-90, 180}, {0, -180}, {0, 0}} {
		updated = read(call("PATCH", path, map[string]any{"latitude": pin[0], "longitude": pin[1]}, 200))
		require.Equal(t, pin[0], updated.Location.Latitude)
		require.Equal(t, pin[1], updated.Location.Longitude)
	}
	require.Equal(t, updated.Location, read(call("GET", path, nil, 200)).Location)

	// Removing incidental padding from an existing venue is not a relocation.
	_, err := pool.Exec(context.Background(), "UPDATE events SET location_name=$2, venue_changed_at=NULL WHERE id=$1", created.ID, "　Club cafe\t")
	require.NoError(t, err)
	cleaned := read(call("PATCH", path, map[string]any{"location_name": "Club cafe"}, 200))
	require.Equal(t, "Club cafe", cleaned.Location.LocationName)
	require.Nil(t, cleaned.VenueChangedAt)

	// Repair a record written by the old API without losing a valid zero pin.
	_, err = pool.Exec(context.Background(), "UPDATE events SET title='   ', description=' ', location_name=' ' WHERE id=$1", created.ID)
	require.NoError(t, err)
	repaired := read(call("PATCH", path, map[string]any{"title": " Repair ride ", "description": " Repaired organizer details. ", "location_name": " Restored cafe ", "latitude": 0, "longitude": 0}, 200))
	require.Equal(t, "Repair ride", repaired.Title)
	require.Equal(t, domain.Location{LocationName: "Restored cafe"}, repaired.Location)
}
