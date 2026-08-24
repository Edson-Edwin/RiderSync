package migrations

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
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

// Simulate losing the HTTP response after the handler has committed the event.
type disconnectedOrganizer struct{ *httptest.ResponseRecorder }

func (w disconnectedOrganizer) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

func checkPublicationRetries(t *testing.T, pool *pgxpool.Pool) {
	ctx := context.Background()
	owner, other := uuid.New(), uuid.New()
	newRouter := func() *gin.Engine {
		r := gin.New()
		r.Use(func(c *gin.Context) { c.Set(middleware.UserIDKey, uuid.MustParse(c.GetHeader("Test-Owner"))) })
		r.POST("/events", handlers.NewEventHandler(application.NewEventService(postgres.NewEventRepository(pool))).CreateEvent)
		return r
	}
	router := newRouter()
	body := `{"title":"Club breakfast","description":"Breakfast before our ride","event_type":"MEETUP","location_name":"Club cafe","latitude":0,"longitude":0,"start_at":"` + time.Now().UTC().Add(48*time.Hour).Format(time.RFC3339) + `"}`
	changed := strings.Replace(body, "Club breakfast", "Club lunch", 1)
	post := func(r *gin.Engine, w http.ResponseWriter, actor uuid.UUID, key, data string) {
		req := httptest.NewRequest("POST", "/events", strings.NewReader(data))
		req.Header.Set("Test-Owner", actor.String())
		if key != "" {
			req.Header.Set("Idempotency-Key", key)
		}
		r.ServeHTTP(w, req)
	}
	call := func(actor uuid.UUID, key, data string, want int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		post(router, w, actor, key, data)
		require.Equal(t, want, w.Code, w.Body.String())
		return w
	}
	id := func(w *httptest.ResponseRecorder) uuid.UUID {
		t.Helper()
		var result domain.Event
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &result))
		require.NotEqual(t, uuid.Nil, result.ID)
		return result.ID
	}
	count := func(user uuid.UUID) int {
		t.Helper()
		var n int
		require.NoError(t, pool.QueryRow(ctx, "SELECT count(*) FROM events WHERE creator_id=$1", user).Scan(&n))
		return n
	}

	lost := disconnectedOrganizer{httptest.NewRecorder()}
	post(router, lost, owner, "lost", body)
	require.Equal(t, 201, lost.Code)
	require.Empty(t, lost.Body.String())
	require.Equal(t, 1, count(owner))
	router = newRouter()
	// An equivalent object with a different serialization must still replay.
	var values map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &values))
	sorted, err := json.MarshalIndent(values, "", "  ")
	require.NoError(t, err)
	original := call(owner, "lost", string(sorted), 201)
	firstID := id(original)
	require.Equal(t, 1, count(owner))
	escaped := strings.Replace(body, "Club breakfast", `Club \u0062reakfast`, 1)
	require.JSONEq(t, original.Body.String(), call(owner, "lost", escaped, 201).Body.String())
	call(owner, "lost", body+"{}", 400)
	_, err = pool.Exec(ctx, "UPDATE events SET title='Edited title',version=version+1 WHERE id=$1", firstID)
	require.NoError(t, err)
	require.JSONEq(t, original.Body.String(), call(owner, "lost", body, 201).Body.String())
	call(owner, "lost", changed, 409)
	call(owner, "lost", `{"title":null}`, 409)
	require.NotEqual(t, firstID, id(call(other, "lost", body, 201)))
	require.NotEqual(t, firstID, id(call(owner, "another", body, 201)))
	require.NotEqual(t, id(call(owner, "", body, 201)), id(call(owner, "", body, 201)))

	// Send two competing payloads through separate HTTP handlers at once.
	otherRouter := newRouter()
	type outcome struct {
		body   string
		result *httptest.ResponseRecorder
	}
	for _, mixed := range []bool{false, true} {
		key := uuid.NewString()
		start := make(chan struct{})
		results := make(chan outcome, 8)
		before := count(owner)
		for i := 0; i < cap(results); i++ {
			data, instance := body, router
			if i%2 == 1 {
				instance = otherRouter
				if mixed {
					data = changed
				}
			}
			go func() {
				<-start
				w := httptest.NewRecorder()
				post(instance, w, owner, key, data)
				results <- outcome{data, w}
			}()
		}
		close(start)
		var saved *httptest.ResponseRecorder
		collected := make([]outcome, 0, cap(results))
		for i := 0; i < cap(results); i++ {
			result := <-results
			collected = append(collected, result)
			if result.result.Code == 201 {
				saved = result.result
			}
		}
		require.NotNil(t, saved)
		for _, result := range collected {
			if mixed && strings.Contains(result.body, "Club breakfast") != strings.Contains(saved.Body.String(), "Club breakfast") {
				require.Equal(t, 409, result.result.Code)
			} else {
				require.Equal(t, 201, result.result.Code, result.result.Body.String())
				require.JSONEq(t, saved.Body.String(), result.result.Body.String())
			}
		}
		require.Equal(t, before+1, count(owner))
	}

	// Failed validation or interrupted persistence releases the key for retry.
	call(owner, "correction", `{"title":null}`, 400)
	call(owner, "correction", strings.Replace(body, "Club breakfast", "  ", 1), 422)
	call(owner, "correction", body, 201)
	call(owner, strings.Repeat("x", 129), body, 400)
	call(owner, "  ", body, 400)
	before := count(owner)
	_, err = pool.Exec(ctx, `CREATE FUNCTION fail_publication_response() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'private persistence details'; END; $$;
      CREATE TRIGGER fail_response BEFORE UPDATE ON event_publication_requests FOR EACH ROW
      WHEN (NEW.request_key='db-failure') EXECUTE FUNCTION fail_publication_response()`)
	require.NoError(t, err)
	failed := call(owner, "db-failure", body, 503)
	require.NotContains(t, failed.Body.String(), "private persistence details")
	require.Equal(t, before, count(owner))
	_, err = pool.Exec(ctx, "DROP TRIGGER fail_response ON event_publication_requests; DROP FUNCTION fail_publication_response()")
	require.NoError(t, err)
	call(owner, "db-failure", body, 201)

	// Erasure can run on the auth service's connection, with a different search_path.
	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, "SET LOCAL search_path=public")
	require.NoError(t, err)
	_, err = tx.Exec(ctx, "UPDATE events_schema.events SET status='DELETED', title='Deleted event',description=NULL WHERE id=$1", firstID)
	require.NoError(t, err)
	require.NoError(t, tx.Commit(ctx))
	require.NotContains(t, call(owner, "lost", body, 410).Body.String(), "Club breakfast")
	call(owner, "lost", changed, 409)
	var scrubbed bool
	require.NoError(t, pool.QueryRow(ctx, "SELECT response IS NULL FROM event_publication_requests WHERE event_id=$1", firstID).Scan(&scrubbed))
	require.True(t, scrubbed)

	// A valid original can cross its start time before the response is recovered.
	soon := time.Now().UTC().Add(2 * time.Second)
	values["start_at"] = soon
	nearStart, err := json.Marshal(values)
	require.NoError(t, err)
	scheduled := call(owner, "about-to-start", string(nearStart), 201)
	<-time.After(time.Until(soon))
	replay := call(owner, "about-to-start", string(nearStart), 201)
	require.Equal(t, scheduled.Body.String(), replay.Body.String())
	call(owner, "new-after-start", string(nearStart), 422)
}
