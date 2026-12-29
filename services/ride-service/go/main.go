package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"github.com/ridersync/platform"
)

type obj = map[string]any
type server struct {
	db, identity      *pgxpool.Pool
	cache             *redis.Client
	client            *http.Client
	secret            []byte
	authURL, internal string
	live, pilot       bool
	limits            requestLimits
}
type call struct {
	*server
	ctx            context.Context
	r              *http.Request
	w              http.ResponseWriter
	user, role, id string
	tx             pgx.Tx
	body           obj
	code           int
}

var env = platform.Env

func enabled(name string) bool { return strings.EqualFold(os.Getenv(name), "true") }
func database(ctx context.Context, raw, user, password string, maxConns int32) *pgxpool.Pool {
	if raw == "" {
		log.Fatal("DATABASE_URL required")
	}
	config, err := pgxpool.ParseConfig(strings.TrimPrefix(raw, "jdbc:"))
	if err != nil {
		log.Fatal("Invalid database configuration")
	}
	if user != "" {
		config.ConnConfig.User = user
	}
	if password != "" {
		config.ConnConfig.Password = password
	}
	delete(config.ConnConfig.RuntimeParams, "currentSchema")
	config.ConnConfig.RuntimeParams["timezone"] = "UTC"
	config.ConnConfig.RuntimeParams["search_path"] = "rides_schema,public"
	config.MaxConns = maxConns
	config.MaxConnIdleTime = 5 * time.Minute
	config.MaxConnLifetime = 20 * time.Minute
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		log.Fatal("Could not configure PostgreSQL")
	}
	return pool
}
func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	s := &server{authURL: strings.TrimSuffix(env("AUTH_SERVICE_URL", "http://auth-service:8081"), "/"), internal: os.Getenv("INTERNAL_API_TOKEN"), secret: []byte(os.Getenv("JWT_SECRET")), live: enabled("REALTIME_AUTHORITY_ENABLED"), pilot: enabled("RIDERSYNC_MAP_PILOT_ENABLED"), client: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	if len(s.secret) < 32 {
		log.Fatal("JWT_SECRET must contain at least 32 bytes")
	}
	user, pass := os.Getenv("SPRING_DATASOURCE_USERNAME"), os.Getenv("SPRING_DATASOURCE_PASSWORD")
	if os.Getenv("DATABASE_URL") != "" {
		user, pass = "", ""
	}
	if render() && os.Getenv("KAFKA_SECURITY_PROTOCOL") == "" {
		check(os.Setenv("KAFKA_SECURITY_PROTOCOL", "SASL_SSL"))
	}
	size := int32(5)
	if platform.Hosted() || render() {
		size = 3
	}
	s.db = database(ctx, env("DATABASE_URL", os.Getenv("SPRING_DATASOURCE_URL")), user, pass, size)
	defer s.db.Close()
	if strings.EqualFold(os.Getenv("AUTH_IDENTITY_MODE"), "database") {
		s.identity = s.db
		if raw := env("AUTH_DATABASE_URL", os.Getenv("AUTH_IDENTITY_JDBC_URL")); raw != "" {
			if os.Getenv("AUTH_DATABASE_URL") == "" {
				user, pass = env("AUTH_IDENTITY_JDBC_USERNAME", user), env("AUTH_IDENTITY_JDBC_PASSWORD", pass)
			}
			s.identity = database(ctx, raw, user, pass, 2)
			defer s.identity.Close()
		}
	}
	address := env("SPRING_DATA_REDIS_HOST", env("REDIS_HOST", "redis")) + ":" + env("SPRING_DATA_REDIS_PORT", env("REDIS_PORT", "6379"))
	if enabled("REDIS_SSL") || render() && os.Getenv("REDIS_SSL") == "" {
		address = "rediss://" + address
	}
	opts, err := platform.RedisOptions(address)
	if err != nil {
		log.Fatal(err)
	}
	if opts.Password == "" {
		opts.Password = os.Getenv("REDIS_PASSWORD")
	}
	if opts.Username == "" {
		opts.Username = os.Getenv("REDIS_USERNAME")
	}
	s.cache = redis.NewClient(opts)
	defer s.cache.Close()
	done := make(chan struct{})
	go func() { defer close(done); s.workers(ctx) }()
	srv := &http.Server{Addr: ":" + env("PORT", "8082"), Handler: s, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 60 * time.Second}
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdown)
	select {
	case <-done:
	case <-shutdown.Done():
	}
}

type failure struct {
	code    int
	payload obj
}

func fail(code int, message string) { panic(failure{code, obj{"message": message}}) }
func field(name, message string)    { panic(failure{400, obj{"field": name, "message": message}}) }
func check(err error) {
	if err != nil {
		panic(err)
	}
}
func str(v any) string     { x, _ := v.(string); return x }
func number(v any) float64 { x, _ := v.(float64); return x }
func object(v any) obj     { x, _ := v.(obj); return x }
func array(v any) []any    { x, _ := v.([]any); return x }
func id(v any) string {
	x, err := uuid.Parse(str(v))
	if err != nil || len(str(v)) != 36 {
		fail(400, "A UUID is required")
	}
	return x.String()
}
func pick(src obj, fields string) obj {
	dst := obj{}
	for _, k := range strings.Fields(fields) {
		dst[k] = src[k]
	}
	return dst
}
func when(v any) time.Time { t, _ := time.Parse(time.RFC3339Nano, str(v)); return t }
func oneOf(v any, values ...string) bool {
	for _, x := range values {
		if v == x {
			return true
		}
	}
	return false
}
func integer(raw string, d, min, max int) int {
	if raw == "" {
		return d
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < min || n > max {
		fail(400, "Invalid number")
	}
	return n
}
func requiredInt(v any, min, max int) int {
	n, ok := v.(float64)
	if !ok || n != float64(int(n)) || int(n) < min || int(n) > max {
		fail(400, "Invalid number")
	}
	return int(n)
}
func jsonBytes(v any) []byte { data, err := json.Marshal(v); check(err); return data }

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	cors := render() || platform.Hosted() || env("CORS_ORIGINS", env("ALLOWED_ORIGINS", env("ALLOWED_ORIGIN", ""))) != ""
	if origin := r.Header.Get("Origin"); cors && origin != "" {
		if !platform.AllowedOrigin(origin) {
			w.WriteHeader(403)
			return
		}
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Allow-Credentials", "true")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
		w.Header().Set("Access-Control-Expose-Headers", "Retry-After")
		w.Header().Set("Access-Control-Max-Age", "3600")
	}
	if r.Method == "OPTIONS" {
		w.WriteHeader(204)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 55*time.Second)
	defer cancel()
	c := &call{server: s, r: r, w: w, ctx: ctx, code: 200}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	defer func() {
		if e := recover(); e != nil {
			c.rollback()
			f, ok := e.(failure)
			if !ok {
				f = failure{500, obj{"message": "Ride operation failed"}}
				if pg, ok := e.(*pgconn.PgError); ok {
					log.Printf("ride database error %s", pg.Code)
					switch pg.Code {
					case "23505", "23503", "40001", "40P01":
						f.code = 409
					case "22001", "23514", "22P02":
						f.code = 400
					}
				} else {
					log.Printf("ride operation failed (%T)", e)
				}
			}
			w.WriteHeader(f.code)
			_ = json.NewEncoder(w).Encode(f.payload)
		}
	}()
	if r.URL.Path == "/health" {
		if s.db.Ping(ctx) != nil {
			w.WriteHeader(503)
			io.WriteString(w, `{"status":"DOWN"}`)
			return
		}
		io.WriteString(w, `{"status":"UP"}`)
		return
	}
	if header := r.Header.Get("Authorization"); r.Header.Values("Authorization") != nil {
		c.authenticate(header)
	}
	result := c.dispatch()
	c.commit()
	w.WriteHeader(c.code)
	if result != nil && c.code != 204 {
		_ = json.NewEncoder(w).Encode(result)
	}
}

func (c *call) begin() {
	if c.tx != nil {
		return
	}
	opts := pgx.TxOptions{}
	if c.r.Method == "GET" || c.r.URL.Path == "/api/v1/rides/graphql" {
		opts.AccessMode = pgx.ReadOnly
		opts.IsoLevel = pgx.RepeatableRead
	}
	c.startTx(opts)
}

// Take the writer's per-rider barrier before any visibility or membership read.
// READ COMMITTED ensures the statement after a lock wait sees the removal.
func (c *call) awaitMembership() {
	opts := pgx.TxOptions{IsoLevel: pgx.ReadCommitted}
	if c.r.Method == "GET" {
		opts.AccessMode = pgx.ReadOnly
	}
	c.startTx(opts)
	if c.live {
		c.exec("SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))", c.membershipKey(c.user))
	}
}
func (c *call) startTx(opts pgx.TxOptions) {
	var err error
	c.tx, err = c.db.BeginTx(c.ctx, opts)
	check(err)
}
func (c *call) commit() {
	if c.tx != nil {
		check(c.tx.Commit(c.ctx))
		c.tx = nil
	}
}
func (c *call) rollback() {
	if c.tx != nil {
		_ = c.tx.Rollback(c.ctx)
		c.tx = nil
	}
}
func (c *call) exec(sql string, args ...any) int64 {
	c.begin()
	tag, err := c.tx.Exec(c.ctx, sql, args...)
	check(err)
	return tag.RowsAffected()
}
func (c *call) rows(sql string, args ...any) []obj {
	c.begin()
	rows, err := c.tx.Query(c.ctx, "SELECT row_to_json(q) FROM ("+sql+") q", args...)
	check(err)
	defer rows.Close()
	data := []obj{}
	for rows.Next() {
		var row obj
		check(rows.Scan(&row))
		data = append(data, row)
	}
	check(rows.Err())
	return data
}
func (c *call) row(sql string, args ...any) obj {
	rows := c.rows(sql, args...)
	if len(rows) == 0 {
		return nil
	}
	return rows[0]
}
func (c *call) requestBody() obj {
	dec := json.NewDecoder(http.MaxBytesReader(c.w, c.r.Body, 8<<20))
	if dec.Decode(&c.body) != nil || c.body == nil || dec.Decode(new(any)) != io.EOF {
		fail(400, "Invalid JSON request")
	}
	return c.body
}
func (c *call) requireUser() {
	if c.user == "" {
		fail(401, "Authentication required")
	}
}
func (c *call) authGet(path, header string, dest any) int {
	timeout := 5 * time.Second
	if header != "" {
		timeout = 3 * time.Second
	}
	ctx, cancel := context.WithTimeout(c.ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", c.authURL+"/api/v1/"+path, nil)
	if err != nil {
		return 503
	}
	if header != "" {
		req.Header.Set("Authorization", header)
	} else if c.internal != "" {
		req.Header.Set("X-Service-Token", c.internal)
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return 503
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return resp.StatusCode
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(dest) != nil {
		return 503
	}
	return 200
}
func (c *call) authenticate(header string) {
	raw, ok := strings.CutPrefix(header, "Bearer ")
	if !ok {
		fail(401, "Invalid session")
	}
	var claims jwt.RegisteredClaims
	_, err := jwt.ParseWithClaims(raw, &claims, func(*jwt.Token) (any, error) { return c.secret, nil }, jwt.WithExpirationRequired(), jwt.WithValidMethods([]string{"HS256", "HS384", "HS512"}))
	uid, parseErr := uuid.Parse(claims.Subject)
	if err != nil || parseErr != nil {
		fail(401, "Invalid session")
	}
	c.user = uid.String()
	if c.identity != nil {
		n, err := c.cache.Exists(c.ctx, "jwt:blacklist:"+raw).Result()
		if err != nil {
			fail(503, "Session verification unavailable")
		}
		if n != 0 {
			fail(401, "Invalid session")
		}
		var verified string
		err = c.identity.QueryRow(c.ctx, "SELECT user_id::text, role FROM auth_schema.active_session_identity_v1($1)", c.user).Scan(&verified, &c.role)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && verified != c.user {
			fail(401, "Invalid session")
		}
		if err == nil {
			return
		}
		var pg *pgconn.PgError
		if !errors.As(err, &pg) || !oneOf(pg.Code, "42883", "3F000") {
			fail(503, "Session verification unavailable")
		}
	}
	var result obj
	switch c.authGet("auth/session-identity", header, &result) {
	case 200:
		if result["user_id"] != c.user {
			fail(401, "Invalid session")
		}
		c.role = str(result["role"])
	case 401, 403:
		fail(401, "Invalid session")
	default:
		fail(503, "Session verification unavailable")
	}
}
func (c *call) profiles(ids []string) (map[string]obj, bool) {
	out := map[string]obj{}
	if len(ids) == 0 {
		return out, true
	}
	var profiles []obj
	if c.authGet("internal/users/batch?ids="+url.QueryEscape(strings.Join(ids, ",")), "", &profiles) != 200 {
		return out, false
	}
	for _, p := range profiles {
		out[str(p["id"])] = p
	}
	return out, true
}
