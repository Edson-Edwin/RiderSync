package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

// Runs against a private schema on native PostgreSQL. The gate has no geospatial dependencies.
func TestAdmissionDeskPostgres(t *testing.T) {
	address := os.Getenv("EVENT_OPS_TEST_DATABASE_URL")
	if address == "" {
		t.Skip("set EVENT_OPS_TEST_DATABASE_URL to run PostgreSQL gate checks")
	}
	ctx := context.Background()
	outer, err := pgxpool.New(ctx, address)
	if err != nil {
		t.Fatal(err)
	}
	defer outer.Close()
	schema := pgx.Identifier{"gate_" + uuid.NewString()[:8]}.Sanitize()
	if _, err = outer.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	defer outer.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE")
	cfg, err := pgxpool.ParseConfig(address)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema + ",public"
	cfg.MaxConns = 3
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE TABLE events(id uuid PRIMARY KEY,creator_id uuid NOT NULL,status text NOT NULL,is_paid boolean,start_at timestamptz,end_at timestamptz);
        CREATE TABLE event_attendees(event_id uuid NOT NULL REFERENCES events(id),user_id uuid NOT NULL,status text NOT NULL,PRIMARY KEY(event_id,user_id));`)
	for _, name := range []string{"008_event_staff.up.sql", "009_event_admissions.up.sql"} {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		exec(string(data))
	}
	event, other, host, guest, second, staff, otherGate := uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New(), uuid.New()
	exec("INSERT INTO events VALUES ($1,$3,'PUBLISHED',false,now(),null),($2,$3,'PUBLISHED',false,now(),null)", event, other, host)
	exec("INSERT INTO event_attendees VALUES ($1,$2,'GOING'),($1,$3,'WAITLISTED')", event, guest, second)
	exec("INSERT INTO event_staff(event_id,user_id,role,accepted) VALUES($1,$2,'CHECK_IN',false),($1,$3,'COHOST',true)", event, staff, otherGate)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	auth := router.Group("/events")
	auth.Use(func(c *gin.Context) {
		id, _ := uuid.Parse(c.GetHeader("X-Test-Actor"))
		c.Set(middleware.UserIDKey, id)
		c.Next()
	})
	AdmissionRoutes(auth, db)
	call := func(method string, e, actor uuid.UUID, action string, form any) (int, map[string]any) {
		b, _ := json.Marshal(form)
		req := httptest.NewRequest(method, "/events/"+e.String()+"/ops/"+action, bytes.NewReader(b))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Test-Actor", actor.String())
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		var result map[string]any
		json.Unmarshal(w.Body.Bytes(), &result)
		return w.Code, result
	}
	expect := func(want int, method string, e, actor uuid.UUID, action string, form any) map[string]any {
		t.Helper()
		status, body := call(method, e, actor, action, form)
		if status != want {
			t.Fatalf("%s status %d expected %d, body %v", action, status, want, body)
		}
		return body
	}
	expect(401, "GET", event, uuid.Nil, "pass", nil)
	expect(404, "GET", event, second, "pass", nil)
	code := expect(200, "GET", event, guest, "pass", nil)["code"]
	scan := map[string]any{"code": code, "attempt_id": uuid.New()}
	expect(404, "POST", event, staff, "check-in", scan)
	expect(404, "POST", event, guest, "check-in", scan)
	expect(422, "POST", other, host, "check-in", scan)
	exec("UPDATE event_staff SET accepted=true WHERE user_id=$1", staff)
	exec("UPDATE events SET start_at=now()+interval '3 hours' WHERE id=$1", event)
	expect(200, "GET", event, guest, "pass", nil)
	expect(404, "POST", event, staff, "check-in", scan)
	exec("UPDATE events SET start_at=now()+interval '30 minutes' WHERE id=$1", event)
	exec("UPDATE event_attendees SET status='CANCELLED' WHERE user_id=$1", guest)
	expect(422, "POST", event, staff, "check-in", scan)
	exec("UPDATE event_attendees SET status='GOING' WHERE event_id=$1", event)
	expect(422, "POST", event, staff, "check-in", scan)
	code = expect(200, "GET", event, guest, "pass", nil)["code"]
	actors := []uuid.UUID{staff, otherGate}
	scans := []map[string]any{{"code": code, "attempt_id": uuid.New()}, {"code": code, "attempt_id": uuid.New()}}
	responses := make([]string, 2)
	var wg sync.WaitGroup
	for i := range actors {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, b := call("POST", event, actors[i], "check-in", scans[i])
			responses[i], _ = b["status"].(string)
		}(i)
	}
	wg.Wait()
	winner := 0
	if responses[1] == "ADMITTED" {
		winner = 1
	}
	if responses[winner] != "ADMITTED" || responses[1-winner] != "ALREADY_ADMITTED" {
		t.Fatalf("competing gates returned %v", responses)
	}
	if b := expect(200, "POST", event, actors[winner], "check-in", scans[winner]); b["status"] != "ADMITTED" {
		t.Fatal("lost response could not be reconciled")
	}
	secondCode := expect(200, "GET", event, second, "pass", nil)["code"]
	expect(409, "POST", event, actors[winner], "check-in", map[string]any{"code": secondCode, "attempt_id": scans[winner]["attempt_id"]})
	if _, err = db.Exec(ctx, "UPDATE event_attendees SET status='CANCELLED' WHERE user_id=$1", guest); err == nil {
		t.Fatal("allowed cancellation after admission")
	}
	exec("DELETE FROM event_staff WHERE user_id=$1", actors[winner])
	expect(404, "POST", event, actors[winner], "check-in", scans[winner])
	exec("UPDATE events SET status='CANCELLED' WHERE id=$1", event)
	expect(404, "GET", event, guest, "pass", nil)
	expect(404, "POST", event, host, "check-in", scans[winner])
}
