package migrations

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

// Exercise the organizer and attendee HTTP handlers against the migrated PostGIS schema.
func checkVenueEdit(t *testing.T, pool *pgxpool.Pool) {
	ctx := context.Background()
	owner, rider, outsider := uuid.New(), uuid.New(), uuid.New()
	actor := owner
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set(middleware.UserIDKey, actor); c.Next() })
	h := handlers.NewEventHandler(application.NewEventService(postgres.NewEventRepository(pool)))
	attendees := postgres.NewAttendeeRepository(pool)
	router.POST("/events", h.CreateEvent)
	router.PATCH("/events/:id", h.UpdateEvent)
	router.GET("/events/:id", h.GetEvent)
	router.GET("/events/venue-changes", handlers.VenueChanges(attendees.VenueChanges))
	call := func(method, path string, body any, want int) *httptest.ResponseRecorder {
		t.Helper()
		data, err := json.Marshal(body)
		require.NoError(t, err)
		req := httptest.NewRequest(method, path, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		require.Equal(t, want, w.Code, w.Body.String())
		return w
	}
	created := call(http.MethodPost, "/events", map[string]any{
		"title": "Breakfast ride", "description": "Join our Sunday ride", "event_type": "MEETUP",
		"start_at":      time.Now().UTC().Add(48 * time.Hour).Format(time.RFC3339),
		"location_name": "Kochi Cafe", "city": "Kochi", "state": "Kerala", "country": "IN",
		"latitude": 9.01, "longitude": 76.01,
	}, http.StatusCreated)
	var original domain.Event
	require.NoError(t, json.Unmarshal(created.Body.Bytes(), &original))
	path := "/events/" + original.ID.String()
	// Older rows can have SQL NULL in optional venue fields. A title-only edit
	// should keep them displayable without creating a venue-change notice.
	_, err := pool.Exec(ctx, "UPDATE events SET address=NULL WHERE id=$1", original.ID)
	require.NoError(t, err)
	unchanged := call(http.MethodPatch, path, map[string]any{"title": "Kochi breakfast ride"}, http.StatusOK)
	require.NoError(t, json.Unmarshal(unchanged.Body.Bytes(), &original))
	require.Nil(t, original.VenueChangedAt)
	_, err = pool.Exec(ctx, "INSERT INTO event_attendees (event_id,user_id,status) VALUES ($1,$2,'GOING')", original.ID, rider)
	require.NoError(t, err)

	for _, bad := range []map[string]any{
		{"city": "New Delhi"}, {"longitude": 77.2}, {"latitude": nil, "longitude": 77.2},
		{"latitude": 91, "longitude": 77.2}, {"event_type": "UNKNOWN", "city": "London", "latitude": 51.5, "longitude": 0}, {"category": "PARTY"},
	} {
		data, err := json.Marshal(bad)
		require.NoError(t, err)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodPatch, path, bytes.NewReader(data)))
		require.Contains(t, []int{http.StatusBadRequest, http.StatusUnprocessableEntity}, w.Code, string(data))
	}
	reload := func() domain.Event {
		var result domain.Event
		require.NoError(t, json.Unmarshal(call(http.MethodGet, path, nil, http.StatusOK).Body.Bytes(), &result))
		return result
	}
	require.Equal(t, original.Location, reload().Location)
	require.Equal(t, original.Version, reload().Version)

	venue := domain.Location{Latitude: 28.61, Longitude: 77.2, LocationName: "Delhi Gate", Address: "Gate 2", City: "New Delhi", State: "Delhi", Country: "India"}
	call(http.MethodPatch, path, map[string]any{
		"latitude": venue.Latitude, "longitude": venue.Longitude, "location_name": venue.LocationName,
		"address": venue.Address, "city": venue.City, "state": venue.State, "country": venue.Country,
		"event_type": "CONCERT",
	}, http.StatusOK)
	actor = rider
	moved := reload()
	require.Equal(t, venue, moved.Location)
	require.Equal(t, "CONCERT", moved.EventType)
	var category string
	require.NoError(t, pool.QueryRow(ctx, "SELECT name FROM event_categories WHERE id=$1", moved.CategoryID).Scan(&category))
	require.Equal(t, moved.EventType, category)
	require.NotNil(t, moved.VenueChangedAt)
	notice := call(http.MethodGet, "/events/venue-changes", nil, http.StatusOK)
	require.Contains(t, notice.Body.String(), "Delhi Gate")
	actor = outsider
	require.JSONEq(t, "[]", call(http.MethodGet, "/events/venue-changes", nil, http.StatusOK).Body.String())
	actor = owner
	call(http.MethodPatch, path, map[string]any{"title": "Updated event title", "event_type": "CHARITY"}, http.StatusOK)
	require.Equal(t, moved.VenueChangedAt, reload().VenueChangedAt)
	_, err = pool.Exec(ctx, "UPDATE event_attendees SET status='CANCELLED' WHERE event_id=$1 AND user_id=$2", original.ID, rider)
	require.NoError(t, err)
	actor = rider
	require.JSONEq(t, "[]", call(http.MethodGet, "/events/venue-changes", nil, http.StatusOK).Body.String())
}
