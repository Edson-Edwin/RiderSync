package handlers

import (
	"context"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	attendeeapp "github.com/ridersync/event-service/internal/application/attendee"
	eventapp "github.com/ridersync/event-service/internal/application/event"
	ticketapp "github.com/ridersync/event-service/internal/application/ticket"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
	"github.com/stretchr/testify/require"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPaidEventQuotesAndHistoryPostgres(t *testing.T) {
	url := os.Getenv("EVENT_OPS_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set EVENT_OPS_TEST_DATABASE_URL for the native PostgreSQL event quote checks")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, url)
	require.NoError(t, err)
	defer admin.Close()
	schema := pgx.Identifier{"quote_" + uuid.NewString()[:8]}.Sanitize()
	_, err = admin.Exec(ctx, "CREATE SCHEMA "+schema)
	require.NoError(t, err)
	defer admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	cfg, err := pgxpool.ParseConfig(url)
	require.NoError(t, err)
	cfg.ConnConfig.RuntimeParams["search_path"] = schema + ",public"
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	require.NoError(t, err)
	defer db.Close()
	exec := func(stmt string, args ...any) {
		t.Helper()
		_, err := db.Exec(ctx, stmt, args...)
		require.NoError(t, err)
	}
	// Local geometry stand-ins keep the fixture independent of PostGIS. The
	// real event, ticket, RSVP repositories and NUMERIC columns exercise money and capacity.
	exec(`CREATE DOMAIN geometry AS point;
       CREATE DOMAIN geography AS point;
       CREATE FUNCTION st_makepoint(x double precision,y double precision) RETURNS point LANGUAGE sql AS 'SELECT point(x,y)';
       CREATE FUNCTION st_setsrid(point,integer) RETURNS point LANGUAGE sql AS 'SELECT $1';
       CREATE FUNCTION st_x(geometry) RETURNS double precision LANGUAGE sql AS 'SELECT ($1::point)[0]';
       CREATE FUNCTION st_y(geometry) RETURNS double precision LANGUAGE sql AS 'SELECT ($1::point)[1]';
       CREATE TABLE event_categories(id uuid PRIMARY KEY,name text);
       INSERT INTO event_categories VALUES(gen_random_uuid(),'MEETUP');
       CREATE TABLE events(id uuid PRIMARY KEY, creator_id uuid,title text,description text,category_id uuid,status text,
         visibility text,event_type text,start_at timestamptz,end_at timestamptz,location point,location_name text,address text,
         city text,state text,country text,cover_image_url text,cover_image_id uuid,capacity int,is_paid bool,ticket_price numeric(10,2),
         attendee_count int,version bigint,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),published_at timestamptz,
         cancelled_at timestamptz,venue_changed_at timestamptz);
       CREATE TABLE event_attendees(event_id uuid,user_id uuid,status text);
       CREATE TABLE event_bookmarks(event_id uuid,user_id uuid);
       CREATE TABLE event_tickets(id uuid PRIMARY KEY,event_id uuid,user_id uuid,purchase_date timestamptz DEFAULT now(),payment_intent_id text,
         status text,qr_code_hash text,price_paid numeric(10,2),created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());`)
	user, legacy := uuid.New(), uuid.New()
	exec("INSERT INTO event_tickets(id,event_id,user_id,status,qr_code_hash,price_paid) VALUES(gen_random_uuid(),$1,$2,'PAID','historical-hash',54.12)", legacy, user)
	for _, name := range []string{"011_event_quote_currency.up.sql", "013_event_venue_time_zone.up.sql", "014_ticket_history_cursor.up.sql"} {
		migration, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", name))
		require.NoError(t, err)
		exec(string(migration))
	}
	events := postgres.NewEventRepository(db)
	handler := NewEventHandler(eventapp.NewEventService(events))
	tickets := NewTicketHandler(ticketapp.NewTicketService(postgres.NewTicketRepository(db), events))
	guests := NewRSVPHandler(attendeeapp.NewRSVPService(postgres.NewAttendeeRepository(db)))
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set(middleware.UserIDKey, user) })
	router.POST("/events", handler.CreateEvent)
	router.PATCH("/events/:id", handler.UpdateEvent)
	router.GET("/events/:id", handler.GetEvent)
	router.POST("/events/:id/checkout", tickets.CheckoutTicket)
	router.GET("/tickets", tickets.GetMyTickets)
	router.DELETE("/events/:id/rsvp", guests.CancelRSVP)
	call := func(method, path, body string, status int) []byte {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		require.Equal(t, status, w.Code, w.Body.String())
		return w.Body.Bytes()
	}
	obj := func(b []byte) map[string]any {
		t.Helper()
		var result map[string]any
		require.NoError(t, json.Unmarshal(b, &result))
		return result
	}
	create := `{"title":"Ride meetup","description":"A breakfast for club riders","event_type":"MEETUP","location_name":"Club gate","latitude":12,"longitude":77,"start_at":"2099-01-01T03:00:00Z","is_paid":true,"ticket_price":PRICE}`
	call("POST", "/events", strings.Replace(create, "PRICE", "10.0000000000000001", 1), 400)
	created := obj(call("POST", "/events", strings.Replace(create, "PRICE", "99999999.99", 1), 201))
	path := "/events/" + created["id"].(string)
	current := obj(call("GET", path, "", 200))
	require.Equal(t, "INR", current["currency"])
	require.Equal(t, float64(9999999999), current["ticket_price_minor"])
	require.NotContains(t, current, "venue_time_zone")
	require.NotContains(t, current, "venue_start_at")
	call("PATCH", path, `{"ticket_price":100000000}`, 400)
	call("PATCH", path, `{"ticket_price":5.111}`, 400)
	call("PATCH", path, `{"ticket_price":100.05}`, 200)
	closed := obj(call("POST", path+"/checkout", "{}", 503))
	require.Equal(t, "PAID_CHECKOUT_UNAVAILABLE", closed["code"])
	require.Equal(t, float64(10005), closed["ticket_price_minor"])
	require.Equal(t, false, closed["checkout_available"])
	exec("INSERT INTO event_attendees VALUES($1,$2,'GOING')", created["id"], user)
	call("DELETE", path+"/rsvp", "", 409)
	var count int
	require.NoError(t, db.QueryRow(ctx, "SELECT count(*) FROM event_attendees WHERE status='GOING'").Scan(&count))
	require.Equal(t, 1, count)
	var ledger []map[string]any
	require.NoError(t, json.Unmarshal(call("GET", "/tickets", "", 200), &ledger))
	require.Len(t, ledger, 1)
	require.Nil(t, ledger[0]["currency"])
	require.Nil(t, ledger[0]["price_paid_minor"])
	require.Equal(t, 54.12, ledger[0]["price_paid"])
	t.Run("stable ticket pages and cancellation", func(t *testing.T) {
		exec("UPDATE event_tickets SET purchase_date=NULL WHERE user_id=$1", user)
		tie := "2099-01-01"
		for i := 0; i < 3; i++ {
			exec("INSERT INTO event_tickets(id,event_id,user_id,purchase_date,status,qr_code_hash,price_paid) VALUES(gen_random_uuid(),$1,$2,$3,'PAID','historical-hash',1)", legacy, user, tie)
		}
		seen := map[string]bool{}
		path := "/tickets?limit=2"
		for page := 0; page < 3; page++ {
			var chunk []map[string]any
			require.NoError(t, json.Unmarshal(call("GET", path, "", 200), &chunk))
			if page == 2 {
				require.Empty(t, chunk)
				break
			}
			require.Len(t, chunk, 2)
			if page == 1 {
				require.Nil(t, chunk[1]["purchase_date"])
			}
			for _, row := range chunk {
				id := row["id"].(string)
				require.False(t, seen[id])
				seen[id] = true
			}
			path = "/tickets?limit=2&after=" + chunk[1]["id"].(string)
		}
		call("GET", "/tickets?limit=101", "", 400)
		call("GET", "/tickets?after=invalid", "", 400)
		canceled, stop := context.WithCancel(ctx)
		stop()
		_, err := postgres.NewTicketRepository(db).GetByUserID(canceled, user, 1, nil)
		require.ErrorIs(t, err, context.Canceled)
	})
	exec("UPDATE events SET currency=NULL WHERE id=$1", created["id"])
	require.Nil(t, obj(call("PATCH", path, `{"title":"New ride meetup"}`, 200))["currency"])
	call("PATCH", path, `{"ticket_price":123}`, 400)
	require.Equal(t, float64(12300), obj(call("PATCH", path, `{"ticket_price":123,"currency":"INR"}`, 200))["ticket_price_minor"])

	t.Run("venue time survives reload and keeps the scheduled instants on zone change", func(t *testing.T) {
		form := `{"title":"Overnight club meetup","description":"Breakfast meetup for our riding club","event_type":"MEETUP",
			"location_name":"Club gate","latitude":27.7,"longitude":85.3,"start_at":"2099-08-14T17:45:00Z",
			"end_at":"2099-08-14T18:45:00Z","venue_time_zone":"Asia/Kathmandu"}`
		created := obj(call("POST", "/events", form, 201))
		path := "/events/" + created["id"].(string)
		reloaded := obj(call("GET", path, "", 200))
		require.Equal(t, "Asia/Kathmandu", reloaded["venue_time_zone"])
		require.Equal(t, "2099-08-14T23:30:00+05:45", reloaded["venue_start_at"])
		require.Equal(t, "2099-08-15T00:30:00+05:45", reloaded["venue_end_at"])
		call("PATCH", path, `{"venue_time_zone":"+05:30"}`, 422)
		updated := obj(call("PATCH", path, `{"venue_time_zone":"Asia/Kolkata","expected_version":1}`, 200))
		require.Equal(t, reloaded["start_at"], updated["start_at"])
		require.Equal(t, reloaded["end_at"], updated["end_at"])
		require.Equal(t, "2099-08-14T23:15:00+05:30", updated["venue_start_at"])
		call("PATCH", path, `{"venue_time_zone":"Asia/Kathmandu","expected_version":1}`, 409)
		withoutEnd := obj(call("PATCH", path, `{"end_at":null,"expected_version":2}`, 200))
		require.Equal(t, "Asia/Kolkata", withoutEnd["venue_time_zone"])
		require.NotContains(t, withoutEnd, "venue_end_at")
	})
}
