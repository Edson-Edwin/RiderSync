package handlers

import (
	"context"
	"encoding/json"
	"github.com/ridersync/platform/session/testsession"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/stretchr/testify/require"
)

func TestHostedEventsPostgres(t *testing.T) {
	testsession.Serve(t)
	address := os.Getenv("EVENT_OPS_TEST_DATABASE_URL")
	if address == "" {
		t.Skip("set EVENT_OPS_TEST_DATABASE_URL for hosted-event isolation checks")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, address)
	require.NoError(t, err)
	defer admin.Close()
	schema := pgx.Identifier{"hosted_" + uuid.NewString()}.Sanitize()
	_, err = admin.Exec(ctx, "CREATE SCHEMA "+schema)
	require.NoError(t, err)
	defer admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	config, err := pgxpool.ParseConfig(address)
	require.NoError(t, err)
	config.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, config)
	require.NoError(t, err)
	defer db.Close()
	exec := func(query string, args ...any) {
		t.Helper()
		_, err := db.Exec(ctx, query, args...)
		require.NoError(t, err)
	}
	exec(`CREATE TABLE events (id uuid PRIMARY KEY, creator_id uuid, title text, visibility text, status text,
		start_at timestamptz, location_name text, city text, created_at timestamptz NOT NULL DEFAULT now())`)
	owner, second, empty := uuid.New(), uuid.New(), uuid.New()
	private, unlisted, public := uuid.New(), uuid.New(), uuid.New()
	exec(`INSERT INTO events (id,creator_id,title,visibility,status,start_at,location_name,city) VALUES
		($1,$4,'Club breakfast','PRIVATE','PUBLISHED',now()+interval '1 day','Old gate','Kochi'),
		($2,$4,'Breakfast link','UNLISTED','PUBLISHED',now()+interval '1 day',NULL,NULL),
		($3,$4,'Public breakfast','PUBLIC','CANCELLED',now()+interval '1 day',NULL,NULL),
		($5,$4,'Removed event','PRIVATE','DELETED',now()+interval '1 day',NULL,NULL),
		($6,$7,'Other event','PRIVATE','PUBLISHED',now()+interval '1 day',NULL,NULL)`,
		private, unlisted, public, owner, uuid.New(), uuid.New(), second)

	secret := uuid.NewString()
	t.Setenv("JWT_SECRET", secret)
	router := gin.New()
	router.Group("/api/v1/events", middleware.OptionalAuth()).GET("/:id", func(c *gin.Context) { c.Status(http.StatusTeapot) })
	router.Group("/api/v1/events", middleware.AuthRequired()).GET("/hosted", HostedEvents(postgres.NewEventRepository(db).HostedEvents))
	call := func(actor uuid.UUID, suffix string, expected int) []byte {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/events/hosted"+suffix, nil)
		if actor != uuid.Nil {
			token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
				"sub": actor.String(), "exp": time.Now().Add(time.Hour).Unix(),
			}).SignedString([]byte(secret))
			require.NoError(t, err)
			req.Header.Set("Authorization", "Bearer "+token)
		}
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, req)
		require.Equal(t, expected, recorder.Code, recorder.Body.String())
		if expected == http.StatusOK {
			require.Equal(t, "private, no-store", recorder.Header().Get("Cache-Control"))
		}
		return recorder.Body.Bytes()
	}
	page := func(actor uuid.UUID, suffix string) event.HostedPage {
		t.Helper()
		var value event.HostedPage
		require.NoError(t, json.Unmarshal(call(actor, suffix, http.StatusOK), &value))
		return value
	}
	call(uuid.Nil, "", http.StatusUnauthorized)
	call(owner, "?offset=-1", http.StatusBadRequest)
	require.JSONEq(t, `{"events":[],"has_more":false}`, string(call(empty, "?creator_id="+owner.String(), http.StatusOK)))
	other := page(second, "?creator_id="+owner.String())
	require.Len(t, other.Events, 1)
	require.Equal(t, "Other event", other.Events[0].Title)

	exec("UPDATE events SET title='Club brunch', location_name='New gate' WHERE id=$1", private)
	updated := page(owner, "")
	require.Len(t, updated.Events, 3)
	byID := make(map[uuid.UUID]event.HostedEvent)
	for _, e := range updated.Events {
		byID[e.ID] = e
	}
	require.Equal(t, "Club brunch", byID[private].Title)
	require.Equal(t, "New gate", byID[private].Location.LocationName)
	require.Equal(t, event.VisibilityPrivate, byID[private].Visibility)
	require.Equal(t, event.VisibilityUnlisted, byID[unlisted].Visibility)
	require.Equal(t, event.VisibilityPublic, byID[public].Visibility)
	require.Equal(t, event.StatusCancelled, byID[public].Status)

	exec(`INSERT INTO events (id,creator_id,title,visibility,status,start_at)
		SELECT gen_random_uuid(),$1,'Other club ride','PUBLIC','PUBLISHED',now()+interval '2 days' FROM generate_series(1,28)`, owner)
	firstPage, lastPage := page(owner, ""), page(owner, "?offset=30")
	require.True(t, firstPage.HasMore)
	require.Len(t, firstPage.Events, event.HostedPageSize)
	require.False(t, lastPage.HasMore)
	require.Len(t, lastPage.Events, 1)
	for _, e := range firstPage.Events {
		require.NotEqual(t, lastPage.Events[0].ID, e.ID)
	}
}
