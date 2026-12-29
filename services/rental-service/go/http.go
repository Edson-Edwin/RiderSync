package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/platform"
)

type database interface {
	QueryRow(context.Context, string, ...any) pgx.Row
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

type request struct {
	ctx      context.Context
	db       database
	user, id string
	query    url.Values
	header   http.Header
	body     []byte
	photoID  string
}

func (r *request) row(query string, args ...any) pgx.Row {
	return r.db.QueryRow(r.ctx, query, args...)
}
func (r *request) exec(query string, args ...any) error {
	_, err := r.db.Exec(r.ctx, query, args...)
	return err
}

// SQL selects the wire fields explicitly. Preserve PostgreSQL numeric values
// through serialization without converting currency to floating point.
func (r *request) one(query string, args ...any) (json.RawMessage, error) {
	var result json.RawMessage
	err := r.row(query, args...).Scan(&result)
	return result, err
}
func (r *request) many(query string, args ...any) (json.RawMessage, error) {
	return r.one("SELECT coalesce(json_agg(item),'[]') FROM ("+query+") AS results(item)", args...)
}

type problem struct {
	code    int
	Message string `json:"message"`
	Field   string `json:"field,omitempty"`
}

func (e *problem) Error() string         { return e.Message }
func fail(code int, msg string) *problem { return &problem{code: code, Message: msg} }
func bad(msg string) *problem            { return fail(400, msg) }
func invalid(field, msg string) *problem { return &problem{400, msg, field} }
func wrongType(field string) *problem    { return invalid(field, "Enter a valid value for "+field+".") }

var denied = fail(403, "You do not have permission to modify this resource")

func classify(err error) *problem {
	var p *problem
	if errors.As(err, &p) {
		return p
	}
	var dbErr *pgconn.PgError
	if errors.As(err, &dbErr) {
		switch dbErr.Code {
		case "23P01":
			return fail(409, "Booking conflicts with an existing reservation")
		case "23505":
			return fail(409, "Resource already exists")
		}
		if strings.HasPrefix(dbErr.Code, "23") || strings.HasPrefix(dbErr.Code, "22") {
			return bad("Invalid resource data")
		}
		log.Printf("rental database error %s at %s:%d", dbErr.Code, dbErr.Routine, dbErr.Line)
	} else if !errors.Is(err, context.Canceled) {
		log.Printf("rental request failed (%T)", err)
	}
	return fail(500, "Internal server error")
}
func respond(w http.ResponseWriter, code int, data any) {
	if data == nil {
		w.WriteHeader(code)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if raw, ok := data.(json.RawMessage); ok {
		_, _ = w.Write(raw)
		return
	}
	_ = json.NewEncoder(w).Encode(data)
}
func (r *request) decode(out any) error {
	if err := json.Unmarshal(r.body, out); err != nil {
		var typeErr *json.UnmarshalTypeError
		if errors.As(err, &typeErr) && typeErr.Field != "" {
			return wrongType(typeErr.Field)
		}
		return bad("Supply a valid JSON request.")
	}
	if bytes.Equal(bytes.TrimSpace(r.body), []byte("null")) {
		return bad("Supply a valid JSON request.")
	}
	return nil
}

func identity(header string, secret []byte) (string, bool) {
	raw, ok := strings.CutPrefix(header, "Bearer ")
	if !ok {
		return "", false
	}
	tok, err := jwt.Parse(raw, func(t *jwt.Token) (any, error) {
		method, ok := t.Method.(*jwt.SigningMethodHMAC)
		if !ok || len(secret) < method.Hash.Size() {
			return nil, jwt.ErrSignatureInvalid
		}
		return secret, nil
	}, jwt.WithValidMethods([]string{"HS256", "HS384", "HS512"}), jwt.WithExpirationRequired())
	if err != nil || !tok.Valid {
		return "", false
	}
	claims := tok.Claims.(jwt.MapClaims)
	sub := claims["sub"]
	if sub == nil {
		sub = claims["user_id"]
	}
	s, _ := sub.(string)
	id, err := uuid.Parse(s)
	if err != nil {
		return "", false
	}
	return id.String(), claims["role"] == "ROLE_ADMIN"
}

type access int

const (
	authenticated access = iota
	public
	admin
)

type endpoint func(*request) (any, error)

func routes(pool *pgxpool.Pool, secret []byte, cors bool) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, h *http.Request) {
		ctx, cancel := context.WithTimeout(h.Context(), 3*time.Second)
		defer cancel()
		if _, err := pool.Exec(ctx, "SELECT 1"); err != nil {
			respond(w, 503, map[string]string{"status": "DOWN"})
			return
		}
		respond(w, 200, map[string]string{"status": "UP"})
	})
	register := func(method, path string, permission access, fn endpoint) {
		mux.HandleFunc(method+" /api/v1/rent"+path, func(w http.ResponseWriter, h *http.Request) {
			user, isAdmin := identity(h.Header.Get("Authorization"), secret)
			if permission != public && user == "" {
				w.WriteHeader(401)
				return
			}
			if permission == admin && !isAdmin {
				w.WriteHeader(403)
				return
			}
			req := &request{ctx: h.Context(), db: pool, user: user, header: h.Header, query: h.URL.Query()}
			for _, part := range []string{"id", "photoId"} {
				if raw := h.PathValue(part); raw != "" {
					id, err := uuid.Parse(raw)
					if err != nil {
						respond(w, 400, wrongType(part))
						return
					}
					if part == "id" {
						req.id = id.String()
					} else {
						req.photoID = id.String()
					}
				}
			}
			if method == "POST" || method == "PATCH" {
				body, err := io.ReadAll(http.MaxBytesReader(w, h.Body, 50<<20))
				if err != nil {
					respond(w, 413, fail(413, "Request body too large"))
					return
				}
				req.body = body
			}
			var data any
			var err error
			if method == "GET" && path != "/owner/dashboard" && path != "/owner/analytics" && path != "/agencies/{id}/bikes" && req.query.Get("paginate") == "" {
				// A single SELECT already reads from a consistent snapshot.
				data, err = fn(req)
			} else {
				opts := pgx.TxOptions{}
				if method == "GET" {
					opts = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
				}
				err = pgx.BeginTxFunc(req.ctx, pool, opts, func(tx pgx.Tx) error {
					req.db = tx
					var callErr error
					data, callErr = fn(req)
					return callErr
				})
			}
			if err != nil {
				p := classify(err)
				if p.Message == "" {
					w.WriteHeader(p.code)
				} else {
					respond(w, p.code, p)
				}
				return
			}
			if method == "DELETE" {
				w.WriteHeader(204)
				return
			}
			respond(w, 200, data)
		})
	}
	register("POST", "/agencies", authenticated, createAgency)
	register("GET", "/agencies/me", authenticated, myAgency)
	register("PATCH", "/agencies/me", authenticated, updateAgency)
	register("DELETE", "/agencies/me", authenticated, deleteAgency)
	register("GET", "/agencies/nearby", public, nearbyAgencies)
	register("GET", "/agencies/{id}", public, agency)
	register("GET", "/agencies/{id}/bikes", public, agencyBikes)
	register("GET", "/admin/agencies", admin, reviewQueue)
	register("PATCH", "/admin/agencies/{id}", admin, reviewAgency)
	register("GET", "/admin/agencies/audit", admin, reviewAudit)
	register("POST", "/bikes", authenticated, createListing)
	register("GET", "/bikes/nearby", public, nearbyBikes)
	register("GET", "/bikes/{id}", public, listing)
	register("GET", "/my/listings", authenticated, myListings)
	register("GET", "/bikes/my/listings", authenticated, myListings)
	register("PATCH", "/bikes/{id}", authenticated, updateListing)
	register("PATCH", "/bikes/{id}/status", authenticated, listingStatus)
	register("DELETE", "/bikes/{id}", authenticated, deleteListing)
	register("GET", "/bikes/{id}/photos", public, photos)
	register("POST", "/bikes/{id}/photos", authenticated, addPhoto)
	register("DELETE", "/bikes/{id}/photos/{photoId}", authenticated, deletePhoto)
	register("PATCH", "/bikes/{id}/photos/reorder", authenticated, reorderPhotos)
	register("GET", "/owner/status", authenticated, ownerStatus)
	register("POST", "/owner/onboard", authenticated, onboard)
	register("GET", "/owner/dashboard", authenticated, dashboard)
	register("GET", "/owner/bookings", authenticated, ownerBookings)
	register("GET", "/owner/calendar", authenticated, calendar)
	register("GET", "/owner/analytics", authenticated, analytics)
	register("POST", "/bookings", authenticated, createBooking)
	register("GET", "/bookings/me", authenticated, myBookings)
	register("GET", "/bookings/{id}", authenticated, booking)
	register("PATCH", "/bookings/{id}/status", authenticated, bookingStatus)
	return http.HandlerFunc(func(w http.ResponseWriter, h *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if origin := h.Header.Get("Origin"); cors && origin != "" {
			w.Header().Add("Vary", "Origin")
			if !platform.AllowedOrigin(origin) {
				w.WriteHeader(403)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Expose-Headers", "Retry-After")
			w.Header().Set("Access-Control-Max-Age", "3600")
		}
		if h.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		mux.ServeHTTP(w, h)
	})
}
