package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func fixture(t *testing.T, user string) *server {
	t.Helper()
	t.Setenv("ROUTING_PROVIDER", "openrouteservice")
	t.Setenv("ROUTING_API_KEY", "fixture")
	t.Setenv("GEOCODING_PROVIDER", "openrouteservice")
	s := &server{authURL: "http://auth.test", secret: []byte(strings.Repeat("test", 12)), pilot: true}
	s.client = &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		var result any
		switch r.URL.Path {
		case "/api/v1/auth/session-identity":
			token, err := jwt.Parse(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "), func(*jwt.Token) (any, error) { return s.secret, nil })
			if err != nil {
				t.Fatalf("unexpected token format")
			}
			subject, _ := token.Claims.GetSubject()
			result = obj{"user_id": subject, "role": "ROLE_USER"}
		case "/api/v1/internal/users/by-email":
			result = obj{"id": user}
		case "/api/v1/internal/users/batch":
			result = []obj{{"id": user, "full_name": "Rider"}}
		case "/v2/directions/driving-car":
			result = obj{"routes": []obj{{"summary": obj{"distance": 25000, "duration": 2700}}}}
		case "/v2/matrix/driving-car":
			result = obj{"distances": [][]int{{0, 2, 1}, {1, 0, 4}, {1, 1, 0}}}
		case "/v2/directions/driving-car/geojson":
			result = obj{"features": []obj{{"geometry": obj{"type": "LineString", "coordinates": [][]int{{0, 0}, {1, 1}}}, "properties": obj{"summary": obj{"distance": 25000, "duration": 2700}}}}}
		case "/geocode/autocomplete", "/geocode/reverse":
			result = obj{"features": []obj{{"geometry": obj{"coordinates": []int{0, 0}}, "properties": obj{"name": "Place", "country": "India"}}}}
		default:
			t.Fatalf("unexpected request to %s", r.URL.Path)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(jsonBytes(result))))}, nil
	})}
	return s
}
func perform(t *testing.T, s *server, user, method, path string, body obj, key string, status int) obj {
	t.Helper()
	r := httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(string(jsonBytes(body))))
	if key != "" {
		r.Header.Set("Idempotency-Key", key)
	}
	if user != "" {
		token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"sub": user, "exp": time.Now().Unix() + 60, "role": "ROLE_ADMIN"})
		raw, err := token.SignedString(s.secret)
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Authorization", "Bearer "+raw)
	}
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != status {
		t.Fatalf("%s %s: got %d, expected %d: %.200s", method, path, w.Code, status, w.Body.String())
	}
	var result any
	if w.Body.Len() > 0 {
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
	}
	if rows, ok := result.([]any); ok {
		return obj{"rows": rows}
	}
	return object(result)
}

func TestRouting(t *testing.T) {
	s := fixture(t, "")
	for _, path := range []string{"geocoding/search?q=place", "geocoding/reverse?lat=0&lon=0"} {
		if len(perform(t, s, "", "GET", path, nil, "", 200)) == 0 {
			t.Fatal("no result")
		}
	}
	perform(t, s, "", "POST", "routing/calculate-route", obj{}, "", 401)
	res := perform(t, s, uuid.NewString(), "POST", "routing/calculate-route", obj{"waypoints": []obj{{"latitude": 0, "longitude": 0}, {"latitude": 1, "longitude": 1}}}, "", 200)
	if res["eta_formatted"] != "45 mins" {
		t.Fatal(res)
	}
}
func TestPrivacyAndValidation(t *testing.T) {
	s := fixture(t, "")
	viewer := uuid.NewString()
	perform(t, s, viewer, "GET", "rides/admin/analytics/growth", nil, "", 403)
	perform(t, s, "", "GET", "rides?mineOnly=true", nil, "", 401)
	perform(t, s, viewer, "POST", "rides/graphql", obj{"query": "unregistered"}, "", 400)
	perform(t, s, viewer, "POST", "rides", obj{"title": "A", "privacy": "invalid"}, "", 400)
	s.pilot = false
	perform(t, s, viewer, "POST", "rides/graphql", obj{}, "", 404)
}
func TestUpdatedStopIdentity(t *testing.T) {
	old := []any{obj{"id": "first", "latitude": 0, "longitude": 0}, obj{"id": "second", "latitude": 0, "longitude": 0, "stop_plan": obj{"kind": "MEAL"}}}
	next := ordered([]any{obj{"sequence_order": 0.0, "latitude": 0, "longitude": 0}, obj{"id": "second", "sequence_order": 4.0}, obj{"sequence_order": 9.0}}, old)
	if object(next[1]["stop_plan"])["kind"] != "MEAL" || next[0]["stop_plan"] != nil {
		t.Fatal("lost stop plan identity")
	}
}

// Expected payloads generated using PublicationIntent.of(creator,key,request,null)
// with the Java service's SNAKE_CASE request mapper.
var receiptFixtures = []struct{ request, java string }{
	{`{"title":"A","privacy":"private","departure_mode":"IMMEDIATE","waypoints":[{"sequence_order":0,"latitude":9,"longitude":76},{"sequence_order":1,"latitude":10,"longitude":77}]}`,
		`[null,{"title":"A","privacy":"PRIVATE","departureMode":"IMMEDIATE","waypoints":[{"sequenceOrder":0,"latitude":9.0,"longitude":76.0,"isStopover":false},{"sequenceOrder":1,"latitude":10.0,"longitude":77.0,"isStopover":false}]}]`},
	{`{"title":"B","scheduled_at":"2032-01-01T00:00:00Z","briefing":{"participant_cap":5,"required_gear":null},"waypoints":[{"sequence_order":0,"latitude":9,"longitude":76},{"sequence_order":1,"latitude":9.1,"longitude":76.01,"stop_plan":{"kind":"REST","dwell_minutes":8}},{"sequence_order":2,"latitude":10,"longitude":77}]}`,
		`[null,{"briefing":{"participant_cap":5,"required_gear":null},"title":"B","scheduledAt":1956528000.000000000,"waypoints":[{"sequenceOrder":0,"latitude":9.0,"longitude":76.0,"isStopover":false},{"sequenceOrder":1,"latitude":9.1,"longitude":76.01,"isStopover":false,"stopPlan":{"kind":"REST","dwellMinutes":8}},{"sequenceOrder":2,"latitude":10.0,"longitude":77.0,"isStopover":false}]}]`},
}

func TestJavaReceipt(t *testing.T) {
	for _, f := range receiptFixtures {
		var b obj
		check(json.Unmarshal([]byte(f.request), &b))
		validateRequest(b)
		var out []any
		dec := json.NewDecoder(strings.NewReader(f.java))
		dec.UseNumber()
		check(dec.Decode(&out))
		if intent(b) != string(jsonBytes(out)) {
			t.Fatalf("different JSON decimal or field representation: %s", intent(b))
		}
	}
}

func TestRidePostgres(t *testing.T) {
	raw := os.Getenv("RIDE_TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("set RIDE_TEST_DATABASE_URL to a disposable migrated database")
	}
	owner, rider, guest, key := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	s := fixture(t, rider)
	s.db = database(context.Background(), raw, "", "", 3)
	defer s.db.Close()
	for _, f := range receiptFixtures {
		var b obj
		check(json.Unmarshal([]byte(f.request), &b))
		validateRequest(b)
		var equal bool
		if err := s.db.QueryRow(t.Context(), "SELECT $1::jsonb::text=$2::jsonb::text", intent(b), f.java).Scan(&equal); err != nil || !equal {
			t.Fatalf("Java receipt mismatch: %v", err)
		}
	}
	var b obj
	check(json.Unmarshal([]byte(receiptFixtures[1].request), &b))
	b["privacy"] = "PRIVATE"
	b["title"] = uuid.NewString()
	delete(b, "scheduled_at")
	ride := perform(t, s, owner, "POST", "rides", b, key, 200)
	if ride["vehicle_profile"] != "motorcycle" {
		t.Fatal("ride without a vehicle profile must use the Java default")
	}
	target := "rides/" + id(ride["id"])
	code := str(ride["join_code"])
	defer func() {
		_, _ = s.db.Exec(context.Background(), "DELETE FROM rides WHERE id=$1", ride["id"])
		_, _ = s.db.Exec(context.Background(), "DELETE FROM ride_outbox WHERE aggregate_key=$1", ride["id"])
		_, _ = s.db.Exec(context.Background(), "DELETE FROM ride_publication_receipts WHERE intent_hash=sha256(convert_to($1,'UTF8'))", owner+"/"+key)
	}()
	if code == "" || number(ride["total_distance_km"]) != 25 || number(ride["participant_count"]) != 1 {
		t.Fatal("bad ride projection")
	}
	if perform(t, s, owner, "POST", "rides", b, key, 200)["id"] != ride["id"] {
		t.Fatal("duplicate publication")
	}
	b["title"] = "different"
	perform(t, s, owner, "POST", "rides", b, key, 409)
	call := func(user, method, suffix string, data obj, status int) obj {
		t.Helper()
		return perform(t, s, user, method, target+suffix, data, "", status)
	}
	perform(t, s, "", "GET", "rides/code/"+code, nil, "", 200)
	page := perform(t, s, owner, "GET", "rides?paginate=true&mineOnly=true", nil, "", 200)
	if len(array(page["data"])) != 1 || len(array(page["joined_ids"])) != 1 {
		t.Fatal("bad page")
	}
	if len(array(perform(t, s, "", "GET", "rides?paginate=true&search="+str(ride["title"]), nil, "", 200)["data"])) != 0 {
		t.Fatal("private ride leaked")
	}
	call("", "GET", "", nil, 401)
	call(rider, "GET", "", nil, 403)
	call(rider, "POST", "/join", nil, 403)
	call(owner, "POST", "/invite", obj{"email": "rider@example.invalid"}, 200)
	perform(t, s, rider, "GET", "rides/invitations/me", nil, "", 200)
	call(rider, "POST", "/participants/"+rider+"/accept", nil, 200)
	call(rider, "GET", "/tracking-members", nil, 200)
	call(rider, "GET", "/participants", nil, 200)
	if call(rider, "GET", "", nil, 200)["join_code"] != nil {
		t.Fatal("join code leaked")
	}
	patch := obj{"expected_updated_at": ride["updated_at"], "briefing": obj{"participant_cap": 3}}
	call(owner, "PATCH", "/briefing", patch, 200)
	call(owner, "PATCH", "/briefing", patch, 409)
	call(owner, "POST", "/optimize", obj{}, 200)
	roles := call(owner, "POST", "/leadership/offers", obj{"user_id": rider, "role": "CO_LEADER", "revision": 0}, 200)
	offer := str(first(roles["offers"])["id"])
	call(rider, "POST", "/leadership/offers/"+offer+"/accept", obj{"revision": roles["revision"]}, 200)
	call(rider, "GET", "/member-view", nil, 200)
	call(guest, "GET", "/member-view", nil, 403)
	state := call(owner, "POST", "/roll-call/actions", obj{"action": "ENABLE", "revision": 0}, 200)
	call(owner, "POST", "/start", nil, 409)
	for _, u := range []string{owner, rider} {
		call(u, "POST", "/roll-call/actions", obj{"action": "CONFIRM", "revision": state["revision"]}, 200)
	}
	call(rider, "POST", "/start", nil, 200)
	call(owner, "PUT", "/statuses/me", obj{"status": "RIDING"}, 200)
	call(rider, "GET", "/statuses", nil, 200)
	call(owner, "POST", "/locations", obj{"latitude": 0, "longitude": 0}, 200)
	call(rider, "GET", "/locations", nil, 200)
	plan := call(rider, "POST", "/rejoin/actions", obj{"action": "REQUEST", "revision": 0}, 200)
	plan = call(owner, "POST", "/rejoin/actions", obj{"action": "PROPOSE", "user_id": rider, "waypoint_id": first(plan["candidates"])["id"], "revision": plan["revision"]}, 200)
	call(rider, "POST", "/rejoin/actions", obj{"action": "ACCEPT", "revision": plan["revision"]}, 200)
	query := obj{"operationName": "RideMap", "variables": obj{"rideId": ride["id"]}, "extensions": obj{"mapRevision": ""}}
	graph := func() obj { return perform(t, s, rider, "POST", "rides/graphql", query, "", 200) }
	query["extensions"] = graph()["extensions"]
	if object(graph()["extensions"])["unchanged"] != true {
		t.Fatal("revision missed")
	}
	call(rider, "DELETE", "", nil, 403)
	call(owner, "DELETE", "/participants/"+rider, nil, 204)
	if len(array(graph()["errors"])) == 0 {
		t.Fatal("revoked map leaked")
	}
	call(owner, "DELETE", "", nil, 204)
}

func TestLocalGatewayAndHostedOrigins(t *testing.T) {
	for _, key := range []string{"SPRING_PROFILES_ACTIVE", "APP_ENV", "CORS_ORIGINS", "ALLOWED_ORIGINS", "ALLOWED_ORIGIN"} {
		t.Setenv(key, "")
	}
	s := fixture(t, "")
	post := func(want int, allow string) {
		r := httptest.NewRequest("POST", "/api/v1/rides", nil)
		r.Header.Set("Origin", "http://127.0.0.1:3001")
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		if w.Code != want || w.Header().Get("Access-Control-Allow-Origin") != allow {
			t.Fatalf("unexpected origin policy: %d %v", w.Code, w.Header())
		}
	}
	post(401, "")
	t.Setenv("SPRING_PROFILES_ACTIVE", "render")
	post(403, "")
	t.Setenv("CORS_ORIGINS", "http://127.0.0.1:3001")
	post(401, "http://127.0.0.1:3001")
}

// Hold the same exclusive advisory lock as revoke until both HTTP requests
// visibly wait in PostgreSQL. A timer alone could miss stale-snapshot bugs.
func TestLiveRevocationBarrier(t *testing.T) {
	raw := os.Getenv("RIDE_TEST_DATABASE_URL")
	if raw == "" {
		t.Skip("set RIDE_TEST_DATABASE_URL to a disposable migrated database")
	}
	owner, rider, ride := uuid.NewString(), uuid.NewString(), uuid.NewString()
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	s := fixture(t, rider)
	s.live = true
	s.db = database(ctx, raw, "", "", 3)
	defer s.db.Close()
	_, err := s.db.Exec(ctx, "INSERT INTO rides(id,creator_id,title,status,privacy) VALUES($1,$2,'Revocation test','ACTIVE','PRIVATE')", ride, owner)
	check(err)
	defer s.db.Exec(context.Background(), "DELETE FROM rides WHERE id=$1", ride)
	_, err = s.db.Exec(ctx, "INSERT INTO ride_participants(ride_id,user_id,status) VALUES($1,$2,'ACCEPTED')", ride, rider)
	check(err)
	writer := &call{server: s, id: ride, user: owner, ctx: ctx, r: httptest.NewRequest("DELETE", "/", nil)}
	defer writer.rollback()
	writer.ride(true)
	writer.exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", writer.membershipKey(rider))
	writer.exec("DELETE FROM ride_participants WHERE ride_id=$1 AND user_id=$2", ride, rider)
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"sub": rider, "exp": time.Now().Unix() + 60})
	rawToken, err := token.SignedString(s.secret)
	check(err)
	type response struct {
		path string
		w    *httptest.ResponseRecorder
	}
	done := make(chan response, 2)
	for _, path := range []string{"membership", "tracking-members"} {
		req := httptest.NewRequestWithContext(ctx, "GET", "/api/v1/rides/"+ride+"/"+path, nil)
		req.Header.Set("Authorization", "Bearer "+rawToken)
		go func() { w := httptest.NewRecorder(); s.ServeHTTP(w, req); done <- response{path, w} }()
	}
	for {
		var waiting int
		check(writer.tx.QueryRow(ctx, `SELECT count(*) FROM pg_locks l WHERE l.locktype='advisory' AND NOT l.granted
   AND l.mode='ShareLock' AND pg_backend_pid()=ANY(pg_blocking_pids(l.pid))`).Scan(&waiting))
		if waiting == 2 {
			break
		}
		select {
		case early := <-done:
			t.Fatalf("%s returned HTTP %d before the removal committed", early.path, early.w.Code)
		case <-ctx.Done():
			t.Fatal("timed out waiting for revocation barrier")
		case <-time.After(10 * time.Millisecond):
		}
	}
	writer.commit()
	for range 2 {
		got := <-done
		if got.path == "tracking-members" {
			if got.w.Code != 403 {
				t.Fatal("tracking roster available after removal")
			}
			continue
		}
		var m obj
		if got.w.Code != 200 || json.Unmarshal(got.w.Body.Bytes(), &m) != nil || m["member"] != false {
			t.Fatal("stale membership after removal")
		}
	}
}

func TestProxyQuotas(t *testing.T) {
	t.Setenv("RIDE_TRUSTED_PROXY_CIDRS", "")
	c := call{server: &server{}, r: httptest.NewRequest("GET", "/", nil)}
	c.r.RemoteAddr = "192.0.2.1:8000"
	c.r.Header.Set("X-Forwarded-For", "198.51.100.7, 203.0.113.1")
	if c.quotaKey() != "192.0.2.1" {
		t.Fatal("trusted arbitrary forwarded address")
	}
	t.Setenv("RIDE_TRUSTED_PROXY_CIDRS", "192.0.2.0/24")
	if c.quotaKey() != "203.0.113.1" {
		t.Fatal("trusted client-supplied prefix")
	}
	for range 120 {
		c.limits.limit(c.quotaKey(), false)
	}
	c.r.Header.Set("X-Forwarded-For", "203.0.113.2")
	c.limits.limit(c.quotaKey(), false)
	c.user = uuid.NewString()
	for range 30 {
		c.limits.limit(c.quotaKey(), true)
	}
	c.user = uuid.NewString()
	c.limits.limit(c.quotaKey(), true)
}

func TestDirectedOpenRoute(t *testing.T) {
	for _, n := range []int{3, 7, 12, 13, 25} {
		m := make([][]float64, n)
		for i := range m {
			m[i] = make([]float64, n)
			for j := range n {
				m[i][j] = float64(2 + (37*i+17*j+i*j)%43)
			}
			if i != 1 {
				m[i][(i+n-1)%n] = 1
			}
		}
		path := openRoute(m)
		if len(path) != n || path[0] != 0 {
			t.Fatal("wrong departure or missing visits")
		}
		seen := map[int]bool{}
		var input, cost float64
		for i, k := range path {
			if seen[k] || k < 0 || k >= n {
				t.Fatal("invalid visit")
			}
			seen[k] = true
			if i > 0 {
				cost += m[path[i-1]][k]
				input += m[i-1][i]
			}
		}
		if cost > input || cost != float64(n-1) {
			t.Fatalf("unexpected open route cost for %d stops: %v", n, cost)
		}
	}
}
