package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/pquerna/otp/totp"
	"github.com/redis/go-redis/v9"
)

// Opt in with AUTH_INTEGRATION=1 and PGHOST pointing at a disposable local
// PostgreSQL instance. Only a fresh, randomly named test database is migrated.
func snapshotServices(t *testing.T) string {
	t.Helper()
	root := os.Getenv("GO_BENCHMARK_SERVICES")
	if !filepath.IsAbs(root) {
		t.Fatal("set GO_BENCHMARK_SERVICES to the absolute services directory of the isolated benchmark snapshot")
	}
	return root
}

func fixture(t *testing.T) *service {
	t.Helper()
	if os.Getenv("AUTH_INTEGRATION") != "1" {
		t.Skip("requires disposable PostgreSQL")
	}
	root := snapshotServices(t)
	host := os.Getenv("PGHOST")
	if !strings.HasPrefix(host, "/") && host != "localhost" && host != "127.0.0.1" {
		t.Fatal("local PGHOST required")
	}
	ctx := t.Context()
	conn, err := pgx.Connect(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	db := "auth_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err = conn.Exec(ctx, "CREATE DATABASE "+db); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := conn.Exec(ctx, "DROP DATABASE "+db); err != nil {
			t.Error(err)
		}
		conn.Close(ctx)
	})
	cfg, err := pgxpool.ParseConfig("dbname=" + db)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = "auth_schema"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	migrations, err := filepath.Glob(filepath.Join(root, "auth-service/src/main/resources/db/migration/V*__*.sql"))
	if err != nil || len(migrations) == 0 {
		t.Fatal("migration set missing")
	}
	number := func(file string) int {
		v, _, _ := strings.Cut(filepath.Base(file), "__")
		n, _ := strconv.Atoi(v[1:])
		return n
	}
	slices.SortFunc(migrations, func(a, b string) int { return number(a) - number(b) })
	for _, path := range migrations {
		sql, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = pool.Exec(ctx, string(sql)); err != nil {
			t.Fatal(path, err)
		}
	}
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { client.Close() })
	return &service{pool: pool, redis: client, key: []byte(uuid.NewString()), ttl: 10 * time.Minute, direct: true, internal: "fixture-service"}
}

type api struct {
	t       *testing.T
	handler http.Handler
	token   string
}

func (a api) request(method, path string, data object) *httptest.ResponseRecorder {
	body, _ := json.Marshal(data)
	r := httptest.NewRequest(method, "/api/v1"+path, bytes.NewReader(body))
	r.Header.Set("Content-Type", "application/json")
	if a.token != "" {
		r.Header.Set("Authorization", "Bearer "+a.token)
	}
	w := httptest.NewRecorder()
	a.handler.ServeHTTP(w, r)
	return w
}

func (a api) call(status int, method, path string, data object) object {
	a.t.Helper()
	w := a.request(method, path, data)
	if w.Code != status {
		a.t.Fatalf("%s %s: expected %d, got %d", method, path, status, w.Code)
	}
	if status == 204 {
		return nil
	}
	var result object
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		a.t.Fatal(err)
	}
	return result
}
func (a api) list(path string) []object {
	a.t.Helper()
	w := a.request("GET", path, nil)
	var result []object
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
		a.t.Fatalf("list %s failed (%d)", path, w.Code)
	}
	return result
}

func TestAuthIntegration(t *testing.T) {
	s := fixture(t)
	ctx := t.Context()
	mailbox := make(chan string, 20)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var mail struct{ TextContent string }
		if json.NewDecoder(r.Body).Decode(&mail) != nil {
			w.WriteHeader(400)
			return
		}
		mailbox <- mail.TextContent
		w.WriteHeader(201)
	}))
	defer provider.Close()
	t.Setenv("EMAIL_API_URL", provider.URL)
	receive := func(pattern string) string {
		t.Helper()
		if err := s.batch(ctx, " AND topic IN "+mailTopics, true); err != nil {
			t.Fatal(err)
		}
		for len(mailbox) > 0 {
			if token := regexp.MustCompile(pattern).FindString(<-mailbox); token != "" {
				return token
			}
		}
		t.Fatal("test email missing")
		return ""
	}
	a := api{t, s.routes(), ""}
	signup := object{"email": "signup@example.com", "password": "test-only-password", "full_name": "Rider"}
	a.call(200, "POST", "/auth/register", signup)
	code := receive(`\b\d{6}\b`)
	challenge := object{"email": signup["email"], "otp": "000000"}
	for range 5 {
		a.call(400, "POST", "/auth/verify-otp", challenge)
	}
	challenge["otp"] = code
	a.call(429, "POST", "/auth/verify-otp", challenge)
	a.call(200, "POST", "/auth/resend-otp", signup)
	challenge["otp"] = receive(`\b\d{6}\b`)
	result := a.call(200, "POST", "/auth/verify-otp", challenge)
	a.call(400, "POST", "/auth/verify-otp", challenge)
	a.token = result.str("access_token")
	id := a.call(200, "GET", "/auth/session-identity", nil).str("user_id")
	if id == "" {
		t.Fatal("missing identity")
	}
	const me = "/users/me"
	const admin = "/admin/users"
	a.call(403, "GET", admin, nil)
	sessions := a.list(me + "/sessions")
	if len(sessions) != 1 || sessions[0].has("token") {
		t.Fatal("session projection invalid")
	}
	refresh := object{"refresh_token": result["refresh_token"]}
	// Only one concurrent rotation may succeed.
	rotations := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { rotations <- a.request("POST", "/auth/refresh", refresh) }()
	}
	var statuses []int
	var rotated object
	for range 2 {
		w := <-rotations
		statuses = append(statuses, w.Code)
		if w.Code == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &rotated); err != nil {
				t.Fatal(err)
			}
		}
	}
	slices.Sort(statuses)
	if !slices.Equal(statuses, []int{200, 401}) || sessions[0]["id"] != a.list(me + "/sessions")[0]["id"] {
		t.Fatal("rotation failed", statuses)
	}
	profile := a.call(200, "PATCH", me, object{"phone_number": "98765 43210", "date_of_birth": "1990-01-01", "address": "test"})
	if profile["phone_number"] != "+919876543210" || profile.has("hashed_password") {
		t.Fatal("profile update failed")
	}
	profile = a.call(200, "PATCH", me, object{"date_of_birth": nil})
	if profile["date_of_birth"] != nil || profile["phone_number"] == nil {
		t.Fatal("profile patch lost fields")
	}
	const bikes = me + "/motorcycles"
	bike := object{"make": "test", "model": "test", "year": 1980, "engine_cc": 500, "is_primary": true}
	saved := a.call(200, "POST", bikes, bike)
	updated := a.call(200, "PUT", bikes+"/"+saved.str("id"), object{"make": "test", "model": "test", "year": nil})
	if updated["year"] != nil || updated["engine_cc"] != float64(500) || updated["is_primary"] != true {
		t.Fatal("motorcycle PATCH semantics failed")
	}
	const contacts = me + "/emergency-contacts"
	contact := object{"name": "Contact", "phone_number": "9876543210"}
	saved = a.call(200, "POST", contacts, contact)
	contact["phone_number"] = "+91 98765 43210"
	a.call(409, "POST", contacts, contact)
	a.call(204, "DELETE", contacts+"/"+saved.str("id"), nil)
	a.call(200, "POST", me+"/support-cases", object{"subject": "Test", "description": "Testing"})
	exported := a.call(200, "POST", me+"/export", signup)
	if !exported.has("support_cases") || exported.has("sessions") {
		t.Fatal("invalid export")
	}
	a.call(200, "POST", "/auth/password-reset-request", signup)
	reset := receive(`[0-9a-f-]{36}`)
	signup["password"] = "test-replacement-password"
	change := object{"token": reset, "new_password": signup["password"]}
	a.call(200, "POST", "/auth/password-reset-confirm", change)
	a.call(400, "POST", "/auth/password-reset-confirm", change)
	a.call(401, "POST", "/auth/refresh", object{"refresh_token": rotated["refresh_token"]})
	setup := a.call(200, "POST", me+"/mfa/setup", signup)
	signup["code"], _ = totp.GenerateCode(setup.str("secret"), time.Now())
	enabled := a.call(200, "POST", me+"/mfa/enable", signup)
	codes := enabled["recovery_codes"].([]any)
	a.call(403, "POST", "/auth/login", signup)
	signup["code"] = codes[0]
	a.token = a.call(200, "POST", "/auth/login", signup).str("access_token")
	a.call(403, "POST", "/auth/login", signup)
	signup["code"] = codes[1]
	a.call(200, "POST", me+"/mfa/disable", signup)
	if _, err := s.pool.Exec(ctx, "UPDATE users SET role='ROLE_ADMIN' WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	target := a.call(200, "POST", admin, object{"email": "other@example.com", "password": "fixture-test"})
	path := admin + "/" + target.str("id")
	a.call(200, "PUT", path, object{"is_active": false, "role": "ROLE_USER"})
	a.call(200, "GET", "/admin/health", nil)
	a.list("/admin/analytics/growth")
	a.call(200, "GET", "/admin/operations/cases?paginate=true", nil)
	a.call(200, "GET", "/admin/operations/audit?paginate=true", nil)
	t.Setenv("ACCOUNT_DELETION_REQUIRED_TABLES", requiredTables)
	a.call(503, "DELETE", path, nil)
	t.Setenv("ACCOUNT_DELETION_REQUIRED_TABLES", "")
	a.call(204, "DELETE", path, nil)
	a.call(204, "DELETE", path, nil)
	var receipts int
	if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE topic='account.deleted'").Scan(&receipts); err != nil || receipts != 1 {
		t.Fatal("duplicate deletion email")
	}
	a.call(200, "POST", "/auth/logout", nil)
	a.call(401, "GET", me, nil)
}

func TestOwnerErasureContracts(t *testing.T) {
	s := fixture(t)
	s.authority = true
	ctx := t.Context()
	t.Setenv("ACCOUNT_DELETION_REQUIRED_TABLES", requiredTables)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := s.pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	root := snapshotServices(t)
	const rides = "ride-service/src/main/resources/db/migration/"
	for _, file := range []string{
		"testdata/owners.sql",
		rides + "V51__account_erasure_contract.sql",
		rides + "V53__live_account_erasure.sql",
		"rental-service/src/main/resources/db/migration/V51__account_erasure_contract.sql",
		"event-service/migrations/051_account_erasure_contract.up.sql",
		"chat-service/account_erasure_v1.sql",
	} {
		if file != "testdata/owners.sql" {
			file = filepath.Join(root, file)
		}
		sql, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		exec("SET LOCAL search_path=events_schema,public;" + string(sql))
	}
	admin, user, ride, listing := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO users(id,email,hashed_password,role) VALUES
 ($1,'leader@example.com','unused','ROLE_ADMIN'),($2,'rider@example.com','unused','ROLE_USER')`, admin, user)
	exec("INSERT INTO rides_schema.rides VALUES($1,$2)", ride, user)
	exec("INSERT INTO rides_schema.ride_participants VALUES($1,$2,'ACCEPTED')", ride, admin)
	exec("INSERT INTO chat_schema.messages(id,ride_id,sender_id) VALUES('fixture',$1,$2)", ride, admin)
	exec("INSERT INTO rental_schema.rental_listings(id,owner_user_id,status) VALUES($1,$2,'ACTIVE')", listing, admin)
	exec("INSERT INTO rental_schema.bookings(id,listing_id,renter_user_id,status) VALUES(gen_random_uuid(),$1,$2,'ACTIVE')", listing, user)
	key := "ride:tracking:{" + ride + "}:"
	if err := s.redis.HSet(ctx, key+"latest", admin, "fixture").Err(); err != nil {
		t.Fatal(err)
	}
	signed, err := s.sign(object{"id": admin, "role": "ROLE_ADMIN"})
	if err != nil {
		t.Fatal(err)
	}
	a := api{t, s.routes(), signed}
	path := "/admin/users/" + user
	a.call(409, "DELETE", path, nil)
	var intact bool
	if err = s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT FROM chat_schema.messages)").Scan(&intact); err != nil || !intact || !s.redis.HExists(ctx, key+"latest", admin).Val() {
		t.Fatal("financial guard failed")
	}
	exec("UPDATE rental_schema.bookings SET status='PENDING'")
	a.call(204, "DELETE", path, nil)
	var cleaned bool
	err = s.pool.QueryRow(ctx, `SELECT NOT EXISTS(SELECT FROM chat_schema.messages)
 AND NOT EXISTS(SELECT FROM rides_schema.rides) AND EXISTS(SELECT FROM rental_schema.bookings WHERE status='CANCELLED')
 AND EXISTS(SELECT FROM account_deletions WHERE user_id=$1)`, user).Scan(&cleaned)
	if err != nil || !cleaned {
		t.Fatal("cross-service cleanup incomplete", err)
	}
	if s.redis.HLen(ctx, key+"fences").Val() != 2 || s.redis.Exists(ctx, key+"latest").Val() != 0 {
		t.Fatal("missing room erasure or live consent fence")
	}
	orphan := uuid.NewString()
	exec("INSERT INTO rental_schema.rental_owners(user_id) VALUES($1)", orphan)
	q := &request{service: s, ctx: ctx, db: s.pool}
	if err = q.reconcile(); err != nil {
		t.Fatal(err)
	}
	if err = s.pool.QueryRow(ctx, "SELECT EXISTS(SELECT FROM account_deletions WHERE user_id=$1)", orphan).Scan(&cleaned); err != nil || !cleaned {
		t.Fatal("orphan repair failed", err)
	}
}

func TestSessionIsolation(t *testing.T) {
	s := fixture(t)
	ctx := t.Context()
	a := api{t, s.routes(), ""}
	b := api{t, a.handler, ""}
	hash, err := hashPassword("fixture-password")
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.pool.Exec(ctx, `INSERT INTO users(email,hashed_password,is_verified) VALUES
 ('first@example.com',$1,true),('second@example.com',$1,true)`, hash)
	if err != nil {
		t.Fatal(err)
	}
	first := object{"email": "first@example.com", "password": "fixture-password"}
	second := object{"email": "second@example.com", "password": "fixture-password"}
	initial := a.call(200, "POST", "/auth/login", first)
	a.token = initial.str("access_token")
	b.token = b.call(200, "POST", "/auth/login", second).str("access_token")
	id := a.call(200, "GET", "/auth/me", nil).str("id")
	bike := object{"make": "Example", "model": "Electric", "is_primary": true}
	contact := object{"name": "Rider", "phone_number": "+12025550100"}
	const me = "/users/me"
	bikeID := a.call(200, "POST", me+"/motorcycles", bike).str("id")
	contactID := a.call(200, "POST", me+"/emergency-contacts", contact).str("id")
	sessionID := a.list(me + "/sessions")[0].str("id")
	b.call(404, "PUT", me+"/motorcycles/"+bikeID, bike)
	b.call(404, "DELETE", me+"/emergency-contacts/"+contactID, nil)
	b.call(404, "DELETE", me+"/sessions/"+sessionID, nil)
	if len(a.list(me+"/motorcycles")) != 1 || len(a.list(me+"/emergency-contacts")) != 1 || len(a.list(me+"/sessions")) != 1 {
		t.Fatal("another user changed private data")
	}
	a.call(401, "GET", "/internal/users/batch?ids="+id, nil)
	r := httptest.NewRequest("GET", "/api/v1/internal/users/batch?ids="+id, nil)
	r.Header.Set("X-Service-Token", s.internal)
	w := httptest.NewRecorder()
	a.handler.ServeHTTP(w, r)
	var profiles []object
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &profiles) != nil || len(profiles) != 1 || profiles[0]["id"] != id || profiles[0].has("hashed_password") {
		t.Fatal("internal user lookup failed")
	}
	a.call(200, "POST", me+"/change-password", object{"current_password": "fixture-password", "new_password": "fixture-updated"})
	a.call(401, "POST", "/auth/refresh", object{"refresh_token": initial["refresh_token"]})
	a.call(401, "POST", "/auth/login", first)
	first["password"] = "fixture-updated"
	a.call(200, "POST", "/auth/login", first)
	if _, err = s.pool.Exec(ctx, "UPDATE users SET is_active=false WHERE id=$1", id); err != nil {
		t.Fatal(err)
	}
	a.call(401, "GET", "/auth/session-identity", nil)
	b.call(200, "GET", "/auth/session-identity", nil)
}

func TestMailRetryLease(t *testing.T) {
	s := fixture(t)
	ctx := t.Context()
	id := uuid.NewString()
	_, err := s.pool.Exec(ctx, `INSERT INTO outbox_events(id,topic,payload) VALUES($1,'account.deleted','{"email":"fixture@example.com"}')`, id)
	if err != nil {
		t.Fatal(err)
	}
	keys := make(chan string, 2)
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var mail struct{ Headers map[string]string }
		if json.NewDecoder(r.Body).Decode(&mail) != nil {
			w.WriteHeader(400)
			return
		}
		keys <- mail.Headers["idempotencyKey"]
		if len(keys) == 1 {
			w.WriteHeader(403)
			_ = json.NewEncoder(w).Encode(object{"message": "unrecognised IP address private-value"})
			return
		}
		w.WriteHeader(400)
		_ = json.NewEncoder(w).Encode(object{"code": "duplicate_parameter", "message": "Idempotency key already used"})
	}))
	defer provider.Close()
	t.Setenv("EMAIL_API_URL", provider.URL)
	for range 2 {
		if err = s.deliverBatch(ctx); err != nil {
			t.Fatal(err)
		}
	}
	var published bool
	var failures int
	var hint string
	err = s.pool.QueryRow(ctx, "SELECT published,error_count,last_error FROM outbox_events WHERE id=$1", id).Scan(&published, &failures, &hint)
	if err != nil || !published || failures != 1 || !strings.Contains(hint, "Authorized IPs") || strings.Contains(hint, "private-value") {
		t.Fatal("provider diagnostic or retry mismatch", err)
	}
	if len(keys) != 2 || <-keys != id || <-keys != id {
		t.Fatal("unstable delivery identity")
	}
}

func TestImmediateSignInAfterLogout(t *testing.T) {
	s := fixture(t)
	password := "temporary-login-fixture"
	hash, err := hashPassword(password)
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.pool.Exec(t.Context(), "INSERT INTO users(email,hashed_password,full_name,is_verified) VALUES('relogin@example.com',$1,'Fixture rider',true)", hash)
	if err != nil {
		t.Fatal(err)
	}
	credentials := object{"email": "relogin@example.com", "password": password}
	anonymous := api{t: t, handler: s.routes()}
	signIn := func() api {
		session := anonymous
		session.token = anonymous.call(200, "POST", "/auth/login", credentials).str("access_token")
		return session
	}
	first := signIn()
	if sessions := first.list("/users/me/sessions"); len(sessions) != 1 || sessions[0]["user_agent"] != nil {
		t.Fatal("an absent User-Agent must remain null")
	}
	for range 3 {
		first.call(200, "POST", "/auth/logout", nil)
		second := signIn()
		first.call(401, "GET", "/users/me", nil)
		if first.token == second.token {
			t.Errorf("new login reused the revoked token")
		}
		second.call(200, "GET", "/users/me", nil)
		first = second
	}
}
