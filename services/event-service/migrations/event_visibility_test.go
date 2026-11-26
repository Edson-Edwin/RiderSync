package migrations

import (
	"bytes"
	"context"
	"encoding/json"
	"github.com/ridersync/platform/session/testsession"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	attendeeApp "github.com/ridersync/event-service/internal/application/attendee"
	eventApp "github.com/ridersync/event-service/internal/application/event"
	ticketApp "github.com/ridersync/event-service/internal/application/ticket"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/handlers"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/stretchr/testify/require"
)

// Exercise audience changes through the same authentication middleware and
// event handlers used by the public and signed-in routes.
func checkEventVisibility(t *testing.T, pool *pgxpool.Pool) {
	testsession.Serve(t)
	ctx := context.Background()
	signingKey := uuid.NewString()
	t.Setenv("JWT_SECRET", signingKey)
	owner, rider, outsider := uuid.New(), uuid.New(), uuid.New()
	events := postgres.NewEventRepository(pool)
	h := handlers.NewEventHandler(eventApp.NewEventService(events))
	bookmarks := handlers.NewBookmarkHandler(postgres.NewBookmarkRepository(pool))
	rsvps := handlers.NewRSVPHandler(attendeeApp.NewRSVPService(postgres.NewAttendeeRepository(pool)))
	tickets := handlers.NewTicketHandler(ticketApp.NewTicketService(postgres.NewTicketRepository(pool), events))
	router := gin.New()
	router.Group("/events", middleware.OptionalAuth()).GET("/:id", h.GetEvent)
	protected := router.Group("/events", middleware.AuthRequired())
	protected.POST("", h.CreateEvent)
	protected.PATCH("/:id", h.UpdateEvent)
	protected.DELETE("/:id", h.DeleteEvent)
	protected.POST("/:id/bookmark", bookmarks.AddBookmark)
	protected.POST("/:id/rsvp", rsvps.RSVP)
	protected.DELETE("/:id/rsvp", rsvps.CancelRSVP)
	protected.POST("/:id/tickets/checkout", tickets.CheckoutTicket)

	request := func(user uuid.UUID, method, path string, body map[string]any, want int) []byte {
		t.Helper()
		payload, err := json.Marshal(body)
		require.NoError(t, err)
		req := httptest.NewRequest(method, path, bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		if user != uuid.Nil {
			token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
				"sub": user.String(), "exp": time.Now().Add(time.Hour).Unix(),
			}).SignedString([]byte(signingKey))
			require.NoError(t, err)
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		require.Equal(t, want, w.Code, "%s %s %s: %s", method, path, payload, w.Body)
		return w.Body.Bytes()
	}
	checkMode := func(data []byte, want event.Visibility) string {
		t.Helper()
		var result event.Event
		require.NoError(t, json.Unmarshal(data, &result))
		require.Equal(t, want, result.Visibility)
		require.NotEqual(t, uuid.Nil, result.ID)
		return "/events/" + result.ID.String()
	}
	start := time.Now().UTC().Add(time.Hour)
	body := map[string]any{
		"title": "Audience test ride", "description": "RiderSync club road trip", "event_type": "MEETUP",
		"start_at": start.Format(time.RFC3339), "location_name": "Assembly point",
		"latitude": 22.57, "longitude": 88.36, "city": "Kolkata",
	}
	for _, invalid := range []any{"", nil, "unlisted", "FRIENDS", 1} {
		body["visibility"] = invalid
		request(owner, "POST", "/events", body, 400)
	}
	delete(body, "visibility")
	checkMode(request(owner, "POST", "/events", body, 201), event.VisibilityPublic)
	body["visibility"] = "PUBLIC"
	checkMode(request(owner, "POST", "/events", body, 201), event.VisibilityPublic)
	body["city"], body["visibility"] = "Club meeting point", "UNLISTED"
	unlisted := checkMode(request(owner, "POST", "/events", body, 201), event.VisibilityUnlisted)
	body["city"], body["visibility"] = "Private meeting point", "PRIVATE"
	private := checkMode(request(owner, "POST", "/events", body, 201), event.VisibilityPrivate)

	for _, user := range []uuid.UUID{uuid.Nil, outsider} {
		checkMode(request(user, "GET", unlisted, nil, 200), event.VisibilityUnlisted)
		require.JSONEq(t, `{"error":"event not found"}`, string(request(user, "GET", private, nil, 404)))
	}
	checkMode(request(owner, "GET", private, nil, 200), event.VisibilityPrivate)
	for _, path := range []string{private, unlisted} {
		for _, value := range []any{"", nil, "ALL", "private", true} {
			request(owner, "PATCH", path, map[string]any{"visibility": value, "confirm_publication": true}, 400)
		}
		request(owner, "PATCH", path, map[string]any{"visibility": "PUBLIC"}, 400)
		request(owner, "PATCH", path, map[string]any{"visibility": "PUBLIC", "confirm_publication": false}, 400)
	}
	checkMode(request(owner, "PATCH", private, map[string]any{"title": "Audience test update", "confirm_publication": true}, 200), event.VisibilityPrivate)
	publish := map[string]any{"visibility": "PUBLIC", "confirm_publication": true}
	request(uuid.Nil, "PATCH", private, publish, 401)
	request(outsider, "PATCH", unlisted, publish, 403)
	request(outsider, "DELETE", unlisted, nil, 403)
	for _, action := range [][2]string{{"PATCH", ""}, {"DELETE", ""}, {"POST", "/rsvp"}, {"DELETE", "/rsvp"}, {"POST", "/bookmark"}, {"POST", "/tickets/checkout"}} {
		require.JSONEq(t, `{"error":"event not found"}`, string(request(outsider, action[0], private+action[1], publish, 404)))
	}
	request(rider, "POST", unlisted+"/rsvp", nil, 200)
	request(rider, "POST", unlisted+"/bookmark", nil, 200)
	request(rider, "POST", unlisted+"/bookmark", nil, 200)

	discovery := postgres.NewDiscoveryRepository(pool)
	checkDiscovery := func(wantCount int) {
		t.Helper()
		for _, user := range []uuid.UUID{uuid.Nil, rider, owner} {
			params := event.DiscoveryParams{UserID: user, SearchTerm: "Audience test", Limit: 20}
			rows, err := discovery.SearchNearby(ctx, params)
			require.NoError(t, err)
			require.Len(t, rows, wantCount)
			count, err := discovery.CountNearby(ctx, params)
			require.NoError(t, err)
			require.Equal(t, wantCount, count)
		}
		stats, err := discovery.GetStats(ctx, 22.57, 88.36, 5)
		require.NoError(t, err)
		require.Equal(t, wantCount, stats.EventsNearby)
		locations, err := discovery.GetPopularLocations(ctx, 22.57, 88.36, 5, 10)
		require.NoError(t, err)
		if wantCount == 2 {
			require.Len(t, locations, 1)
			require.Equal(t, "Kolkata", locations[0].City)
			require.Equal(t, 2, locations[0].EventCount)
		}
	}
	checkDiscovery(2)
	checkMode(request(owner, "PATCH", unlisted, map[string]any{"visibility": "PRIVATE"}, 200), event.VisibilityPrivate)
	request(uuid.Nil, "GET", unlisted, nil, 404)
	checkMode(request(rider, "GET", unlisted, nil, 200), event.VisibilityPrivate)
	request(rider, "PATCH", unlisted, publish, 403)
	request(rider, "DELETE", unlisted+"/rsvp", nil, 200)
	request(rider, "GET", unlisted, nil, 404) // An existing bookmark grants no access.
	request(rider, "POST", unlisted+"/rsvp", nil, 404)
	checkMode(request(owner, "PATCH", private, publish, 200), event.VisibilityPublic)
	checkMode(request(uuid.Nil, "GET", private, nil, 200), event.VisibilityPublic)
	checkDiscovery(3)
	checkMode(request(owner, "PATCH", private, map[string]any{"visibility": "UNLISTED"}, 200), event.VisibilityUnlisted)
	checkDiscovery(2)
	checkMode(request(owner, "PATCH", private, publish, 200), event.VisibilityPublic)
	checkDiscovery(3)
}
