package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/redis/go-redis/v9"
	"github.com/ridersync/platform"
)

type object map[string]any

type db interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

type request struct {
	*service
	ctx                           context.Context
	r                             *http.Request
	db                            db
	body                          object
	user, role, bearer, ip, agent string
	expires                       time.Time
	queued                        bool
}

type endpoint func(*request) (any, error)
type access int

const (
	public access = iota
	internal
	authenticated
	admin
)

type rejection struct {
	status int
	msg    string
}

func (e *rejection) Error() string                     { return e.msg }
func reject(status int, msg string) error              { return &rejection{status, msg} }
func bad(msg string) error                             { return reject(400, msg) }
func message(msg string) object                        { return object{"message": msg} }
func (b object) str(k string) string                   { v, _ := b[k].(string); return v }
func (b object) has(k string) bool                     { _, ok := b[k]; return ok }
func (q *request) row(sql string, args ...any) pgx.Row { return q.db.QueryRow(q.ctx, sql, args...) }
func (q *request) exec(sql string, args ...any) error {
	_, err := q.db.Exec(q.ctx, sql, args...)
	return err
}
func (q *request) one(sql string, args ...any) (object, error) {
	var data object
	err := q.row("SELECT row_to_json(item) FROM ("+sql+") item", args...).Scan(&data)
	return data, err
}
func (q *request) list(sql string, args ...any) ([]json.RawMessage, error) {
	rows, err := q.db.Query(q.ctx, "SELECT row_to_json(item) FROM ("+sql+") item", args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[json.RawMessage])
}

func (s *service) routes() http.Handler {
	mux := http.NewServeMux()
	add := func(pattern string, level access, handler endpoint) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
			defer cancel()
			ip, _, _ := net.SplitHostPort(r.RemoteAddr)
			if x, _, _ := strings.Cut(r.Header.Get("X-Forwarded-For"), ","); strings.TrimSpace(x) != "" {
				ip = strings.TrimSpace(x)
			}
			q := &request{service: s, ctx: ctx, r: r, db: s.pool, ip: ip, agent: r.UserAgent()}
			if strings.HasPrefix(r.URL.Path, "/api/v1/auth/") && pattern != "GET /api/v1/auth/session-identity" {
				if allowed, err := authLimit.Run(ctx, s.redis, []string{"rate_limit:" + ip}, time.Now().UnixMilli()).Int(); err == nil && allowed == 0 {
					http.Error(w, "Too many requests. Please try again later.", 429)
					return
				}
			}
			r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
			data, err := q.dispatch(level, handler)
			status := 200
			if err != nil {
				status, data = failure(err, r.URL.Path)
			} else if data == nil {
				status = 204
			}
			if level == admin && q.role == "ROLE_ADMIN" && r.Method != "GET" && r.Method != "HEAD" {
				if err := q.audit("ADMIN_"+r.Method, truncate(r.URL.Path, 128), fmt.Sprintf("HTTP %d", status)); err != nil {
					log.Print("admin audit write failed")
				}
			}
			if status != 204 {
				w.Header().Set("Content-Type", "application/json")
			}
			w.WriteHeader(status)
			if status != 204 {
				_ = json.NewEncoder(w).Encode(data)
			}
		})
	}
	add("GET /health", public, func(q *request) (any, error) {
		if err := q.pool.Ping(q.ctx); err != nil {
			return nil, reject(503, "DOWN")
		}
		return object{"status": "UP"}, nil
	})
	add("POST /api/v1/auth/register", public, (*request).register)
	add("POST /api/v1/auth/verify-otp", public, (*request).verify)
	add("POST /api/v1/auth/resend-otp", public, (*request).resend)
	add("POST /api/v1/auth/login", public, (*request).login)
	add("POST /api/v1/auth/token", public, (*request).login)
	add("POST /api/v1/auth/refresh", public, (*request).refresh)
	add("POST /api/v1/auth/password-reset-request", public, (*request).resetRequest)
	add("POST /api/v1/auth/password-reset-confirm", public, (*request).resetConfirm)
	add("POST /api/v1/auth/logout", authenticated, (*request).logout)
	add("GET /api/v1/auth/session-identity", authenticated, func(q *request) (any, error) { return object{"user_id": q.user, "role": q.role}, nil })
	add("GET /api/v1/auth/me", authenticated, (*request).profile)
	add("GET /api/v1/internal/users/by-email", internal, (*request).byEmail)
	add("GET /api/v1/internal/users/batch", internal, (*request).batch)
	profileRoutes(add)
	accountRoutes(add)
	adminRoutes(add)
	// Local web clients use the same-origin gateway, which owns CORS.
	// Enforce the allowlist for directly exposed or explicitly configured APIs.
	cors := renderProfile() || env("CORS_ORIGINS", env("ALLOWED_ORIGINS", env("ALLOWED_ORIGIN", ""))) != ""
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		if origin := r.Header.Get("Origin"); cors && origin != "" {
			h.Add("Vary", "Origin")
			if !platform.AllowedOrigin(origin) {
				http.Error(w, "Origin forbidden", 403)
				return
			}
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			h.Set("Access-Control-Expose-Headers", "Retry-After")
			h.Set("Access-Control-Max-Age", "3600")
		}
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

type registrar func(string, access, endpoint)

func (q *request) dispatch(level access, handler endpoint) (any, error) {
	r := q.r
	if level == internal && q.internal != "" && subtle.ConstantTimeCompare([]byte(q.internal), []byte(r.Header.Get("X-Service-Token"))) != 1 {
		return nil, reject(401, "Unauthorized")
	}
	if level >= authenticated {
		if err := q.authenticate(); err != nil {
			return nil, err
		}
		if level == admin && q.role != "ROLE_ADMIN" {
			return nil, reject(403, "Forbidden")
		}
	}
	if id := r.PathValue("id"); id != "" {
		parsed, err := uuid.Parse(id)
		if err != nil {
			return nil, bad("Invalid identifier")
		}
		r.SetPathValue("id", parsed.String())
	}
	if r.Method == "GET" || r.Method == "HEAD" {
		return handler(q)
	}
	if r.Method != "DELETE" && r.URL.Path != "/api/v1/auth/logout" {
		if r.URL.Path == "/api/v1/auth/token" {
			if err := r.ParseForm(); err != nil {
				return nil, bad("Invalid form")
			}
			q.body = object{"email": r.PostForm.Get("username"), "password": r.PostForm.Get("password")}
			q.ip, q.agent = "unknown", "unknown"
		} else {
			decoder := json.NewDecoder(r.Body)
			decoder.UseNumber()
			if decoder.Decode(&q.body) != nil || q.body == nil || decoder.Decode(new(any)) != io.EOF {
				return nil, bad("Invalid request body")
			}
			// Reject malformed field types before persisting a challenge or
			// sending an unencodable value to PostgreSQL.
			for field, value := range q.body {
				if value == nil {
					continue
				}
				switch field {
				case "email", "password", "new_password", "current_password", "full_name", "phone_number", "avatar_url",
					"nationality", "blood_group", "gender", "date_of_birth", "address", "role", "make", "model", "license_plate",
					"color", "owner_name", "name", "relationship", "subject", "description", "reference", "resolution":
					if v, ok := value.(string); !ok || strings.IndexByte(v, 0) >= 0 {
						return nil, bad("Invalid " + field)
					}
				}
			}
		}
	}
	tx, err := q.pool.Begin(q.ctx)
	if err != nil {
		return nil, err
	}
	q.db = tx
	defer func() { _ = tx.Rollback(context.Background()); q.db = q.pool }()
	data, err := handler(q)
	// Incorrect OTP attempts are durable even when the client receives HTTP 400.
	if err != nil && !errors.Is(err, wrongOTP) {
		return nil, err
	}
	if commitErr := tx.Commit(q.ctx); commitErr != nil {
		return nil, commitErr
	}
	if q.queued {
		select {
		case q.notify <- struct{}{}:
		default:
		}
	}
	return data, err
}

func failure(err error, path string) (int, object) {
	var e *rejection
	var pg *pgconn.PgError
	switch {
	case errors.As(err, &e):
		if path == "/health" {
			return 503, object{"status": "DOWN"}
		}
	case errors.Is(err, pgx.ErrNoRows):
		e = &rejection{404, "Not found"}
	case errors.As(err, &pg) && pg.Code == "23505":
		e = &rejection{409, "Already exists"}
	case pg != nil && strings.HasPrefix(pg.Code, "22"):
		e = &rejection{400, "Invalid value"}
	default:
		// SQL errors can include credential values. Log their class only.
		if pg != nil {
			log.Printf("auth query failed (SQLSTATE %s)", pg.Code)
		} else {
			log.Printf("auth request failed (%T)", err)
		}
		e = &rejection{500, "Internal server error"}
	}
	return e.status, object{"status": e.status, "error": http.StatusText(e.status), "message": e.msg, "timestamp": time.Now().UTC(), "path": path}
}

func (s *service) parse(token string) (string, time.Time, error) {
	claims := new(jwt.RegisteredClaims)
	_, err := jwt.ParseWithClaims(token, claims, func(t *jwt.Token) (any, error) {
		if h, ok := t.Method.(*jwt.SigningMethodHMAC); !ok || h.Hash.Size() > len(s.key) {
			return nil, jwt.ErrSignatureInvalid
		}
		return s.key, nil
	}, jwt.WithValidMethods([]string{"HS256", "HS384", "HS512"}), jwt.WithExpirationRequired(), jwt.WithStrictDecoding())
	if err != nil {
		return "", time.Time{}, err
	}
	id, err := uuid.Parse(claims.Subject)
	if err != nil {
		return "", time.Time{}, err
	}
	return id.String(), claims.ExpiresAt.Time, nil
}

func (q *request) authenticate() error {
	header := q.r.Header.Get("Authorization")
	token, ok := strings.CutPrefix(header, "Bearer ")
	unauthorized := reject(401, "Unauthorized")
	if !ok {
		return unauthorized
	}
	id, expiry, err := q.parse(token)
	if err != nil {
		return unauthorized
	}
	revoked, err := q.redis.Exists(q.ctx, "jwt:blacklist:"+token).Result()
	if err != nil {
		return reject(503, "Session verification unavailable")
	}
	if revoked > 0 {
		return unauthorized
	}
	err = q.row("SELECT role FROM active_session_identity_v1($1)", id).Scan(&q.role)
	if errors.Is(err, pgx.ErrNoRows) {
		return unauthorized
	}
	q.user, q.bearer, q.expires = id, token, expiry
	return err
}

var authLimit = redis.NewScript(`local now=tonumber(ARGV[1])
local window=math.floor(now/60000)
local key=KEYS[1]..':'..window
local previous=tonumber(redis.call('GET',KEYS[1]..':'..(window-1)) or '0')
local current=tonumber(redis.call('GET',key) or '0')
if math.floor(previous*((60000-now%60000)/60000))+current>=100 then return 0 end
redis.call('INCR',key)
redis.call('EXPIRE',key,120)
return 1`)
