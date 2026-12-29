package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/segmentio/kafka-go"
)

func TestPricing(t *testing.T) {
	start := time.Now().Truncate(time.Microsecond)
	for unit, d := range map[string]time.Duration{"HOURLY": time.Hour, "DAILY": 24 * time.Hour, "MONTHLY": 720 * time.Hour} {
		for delta, want := range map[time.Duration]int64{0: 1, time.Microsecond: 2, -time.Microsecond: 1} {
			if got := billingUnits(start, start.Add(d+delta), unit); got != want {
				t.Errorf("%s %s got %d units", unit, delta, got)
			}
		}
	}
	for value, want := range map[string]bool{"100.010": true, "1e-2": true, "0": false, "0.001": false, "99999999.99": true, "100000000": false, "100.000000000000001": false, "1e100000": false} {
		if got := validateRate(value); got != want {
			t.Errorf("rate %s accepted=%v", value, got)
		}
	}
}

func TestStateMachine(t *testing.T) {
	allowed := map[string][]string{"PENDING": {"CANCELLED", "EXPIRED", "CONFIRMED"}, "CONFIRMED": {"CANCELLED", "ACTIVE"}, "ACTIVE": {"COMPLETED"}}
	for _, current := range bookingStates {
		for _, next := range bookingStates {
			want := slices.Contains(allowed[current], next)
			if (checkTransition(current, next, true, false) == nil) != want {
				t.Errorf("owner %s to %s", current, next)
			}
			if (checkTransition(current, next, false, true) == nil) != (want && next == "CANCELLED") {
				t.Errorf("renter %s to %s", current, next)
			}
			if checkTransition(current, next, false, false) != denied {
				t.Errorf("stranger %s to %s", current, next)
			}
		}
	}
}

func TestPublication(t *testing.T) {
	apply := func(b *bike, raw string) error {
		var p patch
		if err := json.Unmarshal([]byte(raw), &p); err != nil {
			t.Fatal(err)
		}
		return b.apply(p, false)
	}
	for _, raw := range []string{
		`{"make":1}`, `{"year":2020.1}`, `{"dailyPrice":"100"}`, `{"hasRc":null}`,
		`{"latitude":0}`, `{"longitude":2}`, `{"documentsReviewed":true}`, `{"status":"ACTIVE"}`,
		`{"hasRentalPermission":1}`, `{"year":"2000"}`, `{"hourlyPrice":123.456}`,
	} {
		b := bike{status: "INACTIVE"}
		if apply(&b, raw) == nil {
			t.Errorf("accepted %s", raw)
		}
	}
	b := bike{status: "INACTIVE", reviewRequired: true}
	if err := apply(&b, `{"hasRc":true,"hasPermit":false,"hasPuc":true,"hasInsurance":true,"dailyPrice":10.2}`); err != nil || !b.reviewRequired {
		t.Fatal("silent document review")
	}
	if err := apply(&b, `{"documentsReviewed":true,"hasRc":true,"hasPermit":true,"hasPuc":true,"hasInsurance":false}`); err != nil || b.reviewRequired || b.daily == nil {
		t.Fatal("document review or omitted price")
	}
	if err := apply(&b, `{"dailyPrice":null}`); err != nil || b.daily != nil {
		t.Fatal("price not cleared")
	}
}

type api struct {
	t       *testing.T
	handler http.Handler
}
type obj = map[string]any

var testKey = []byte(uuid.NewString() + uuid.NewString())

func token(t *testing.T, id, role string, expires time.Time) string {
	t.Helper()
	raw, err := jwt.NewWithClaims(jwt.SigningMethodHS512, jwt.MapClaims{"sub": id, "role": role, "exp": expires.Unix()}).SignedString(testKey)
	if err != nil {
		t.Fatal(err)
	}
	return "Bearer " + raw
}

func (a api) request(method, path, auth string, payload any, key string) *httptest.ResponseRecorder {
	body, _ := json.Marshal(payload)
	req := httptest.NewRequest(method, "/api/v1/rent"+path, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	w := httptest.NewRecorder()
	a.handler.ServeHTTP(w, req)
	return w
}
func (a api) call(status int, method, path, auth string, payload any) obj {
	a.t.Helper()
	w := a.request(method, path, auth, payload, "")
	if w.Code != status {
		a.t.Fatalf("%s %s got %d want %d", method, path, w.Code, status)
	}
	if w.Body.Len() == 0 {
		return nil
	}
	var o obj
	if w.Body.Bytes()[0] == '[' {
		var items []any
		if err := json.Unmarshal(w.Body.Bytes(), &items); err != nil {
			a.t.Fatal(err)
		}
		return obj{"data": items}
	}
	if err := json.Unmarshal(w.Body.Bytes(), &o); err != nil {
		a.t.Fatal(err)
	}
	return o
}
func TestPrivateRoutes(t *testing.T) {
	a := api{t, routes(nil, testKey, false)}
	id := uuid.NewString()
	expired := token(t, id, "ROLE_ADMIN", time.Now().Add(-time.Minute))
	for _, path := range []string{"/my/listings", "/bikes/my/listings", "/agencies/me", "/owner/status", "/admin/agencies", "/bookings/me"} {
		a.call(401, "GET", path, "", nil)
		a.call(401, "GET", path, expired, nil)
	}
	a.call(403, "GET", "/admin/agencies", token(t, id, "ROLE_USER", time.Now().Add(time.Hour)), nil)
}

type sink struct {
	err     error
	records []kafka.Message
}

func (s *sink) WriteMessages(ctx context.Context, msg ...kafka.Message) error {
	s.records = append(s.records, msg...)
	return s.err
}

// Run only with a dedicated, disposable, migrated PostGIS database and no
// other writers or relays. This test owns its fixtures and their outbox.
func TestPostGIS(t *testing.T) {
	dsn := os.Getenv("RENTAL_DISPOSABLE_TEST_DSN")
	if dsn == "" {
		t.Skip("set RENTAL_DISPOSABLE_TEST_DSN for the isolated integration suite")
	}
	ctx := t.Context()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal("test database configuration")
	}
	defer db.Close()
	var empty bool
	if err := db.QueryRow(ctx, "SELECT NOT EXISTS(SELECT 1 FROM rental_schema.outbox_events)").Scan(&empty); err != nil || !empty {
		t.Fatal("requires isolated, migrated rental schema with an empty outbox")
	}
	a := api{t, routes(db, testKey, false)}
	health := httptest.NewRecorder()
	a.handler.ServeHTTP(health, httptest.NewRequest("GET", "/health", nil))
	if health.Code != 200 || strings.TrimSpace(health.Body.String()) != `{"status":"UP"}` {
		t.Fatal("database health response")
	}
	expires := time.Now().Add(time.Hour)
	owner := token(t, uuid.NewString(), "ROLE_ADMIN", expires)
	renter := token(t, uuid.NewString(), "ROLE_USER", expires)
	other := token(t, uuid.NewString(), "ROLE_ADMIN", expires)
	a.call(404, "GET", "/agencies/me", owner, nil)
	a.call(200, "POST", "/owner/onboard", owner, obj{"businessName": "Test Rental"})
	agency := a.call(200, "POST", "/agencies", owner, obj{"name": "Test Agency", "latitude": 9, "longitude": 76})
	aid := agency["id"].(string)
	a.call(200, "GET", "/agencies/"+aid, "", nil)
	a.call(200, "GET", "/agencies/nearby?lat=9&lon=76", "", nil)
	if a.call(200, "GET", "/owner/status", owner, nil)["isOwner"] != true {
		t.Fatal("missing owner")
	}
	review := obj{"status": "VERIFIED", "note": "test"}
	a.call(403, "PATCH", "/admin/agencies/"+aid, owner, review)
	a.call(409, "PATCH", "/admin/agencies/"+aid, other, review)
	a.call(200, "PATCH", "/agencies/me", owner, obj{"licenseNumber": "test", "licenseValidity": time.Now().Add(48 * time.Hour).Format(time.DateOnly), "licensingAuthority": "test"})
	a.call(200, "PATCH", "/admin/agencies/"+aid, other, review)
	a.call(200, "GET", "/admin/agencies?status=VERIFIED&paginate=true", other, nil)
	a.call(200, "GET", "/admin/agencies/audit", other, nil)
	a.call(200, "PATCH", "/agencies/me", owner, obj{"licenseValidity": nil})
	listing := obj{"agencyId": aid, "hasRentalPermission": true, "make": " Test ", "model": "Bike", "year": 2025,
		"dailyPrice": 100.01, "latitude": 9, "longitude": 76, "pickupInstructions": "original", "photos": []obj{{"mediaUrl": "photo-one"}}}
	a.call(403, "POST", "/bikes", other, listing)
	bike := a.call(200, "POST", "/bikes", owner, listing)
	if bike["documentReviewRequired"] != false || bike["pickupInstructions"] != "original" || bike["hasRentalPermission"] != true {
		t.Fatal("owner listing fields")
	}
	id := bike["id"].(string)
	path := "/bikes/" + id
	a.call(403, "PATCH", path, other, obj{"model": "changed"})
	pub := a.call(200, "GET", path, renter, nil)
	if _, leaked := pub["documentReviewRequired"]; leaked || pub["pickupInstructions"] != nil || pub["bikeTitle"] != "Test Bike (2025)" {
		t.Fatal("private fields or derived title")
	}
	a.call(200, "GET", "/my/listings", owner, nil)
	a.call(200, "GET", "/bikes/my/listings", owner, nil)
	a.call(200, "GET", "/agencies/"+aid+"/bikes?paginate=true", "", nil)
	for _, q := range []string{"", "&pricing=DAILY&sort=price_asc&radius=10000", "&pricing=DAILY&sort=price_desc", "&sort=type_agency"} {
		found := a.call(200, "GET", "/bikes/nearby?lat=9&lon=76&paginate=true"+q, "", nil)
		if len(found["data"].([]any)) == 0 {
			t.Fatal("missing nearby listing")
		}
	}
	photo := a.call(200, "POST", path+"/photos", owner, obj{"mediaUrl": "photo-two"})
	pid := photo["id"].(string)
	a.call(200, "PATCH", path+"/photos/reorder", owner, []string{pid})
	if a.call(200, "GET", path, owner, nil)["primaryImageUrl"] != "photo-two" {
		t.Fatal("reorder")
	}
	a.call(204, "DELETE", path+"/photos/"+pid, owner, nil)
	a.call(200, "PATCH", path+"/status?status=INACTIVE", owner, nil)
	a.call(404, "GET", path+"/photos", other, nil)
	a.call(200, "GET", path+"/photos", owner, nil)
	a.call(200, "PATCH", path+"/status?status=ACTIVE", owner, nil)

	start := time.Now().Add(48 * time.Hour).UTC().Truncate(time.Microsecond)
	end := start.Add(24*time.Hour + time.Microsecond)
	intent := obj{"listingId": id, "startTime": start, "endTime": end, "pricingUnit": "DAILY", "renterName": "  Renter  "}
	key := uuid.NewString()
	responses := make([]*httptest.ResponseRecorder, 6)
	var wg sync.WaitGroup
	for i := range responses {
		wg.Go(func() { responses[i] = a.request("POST", "/bookings", renter, intent, key) })
	}
	wg.Wait()
	var bookingID string
	for _, w := range responses {
		var b obj
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &b) != nil {
			t.Fatalf("retry got %d", w.Code)
		}
		if bookingID == "" {
			bookingID = b["id"].(string)
		}
		if b["id"] != bookingID || b["status"] != "PENDING" || b["paymentStatus"] != "UNPAID" || b["totalAmount"] != 200.02 {
			t.Fatal("retry identity, state or pricing")
		}
	}
	if a.request("POST", "/bookings", other, intent, key).Code != 409 {
		t.Fatal("overlap accepted")
	}
	intent["startTime"] = end
	intent["endTime"] = end.Add(time.Hour)
	if a.request("POST", "/bookings", renter, intent, key).Code != 409 {
		t.Fatal("conflicting retry")
	}
	if a.request("POST", "/bookings", other, intent, key).Code != 200 {
		t.Fatal("adjacent slot or other renter's key rejected")
	}
	receipt := "/bookings/" + bookingID
	a.call(200, "PATCH", path, owner, obj{"pickupInstructions": "changed"})
	a.call(404, "GET", receipt, other, nil)
	mine := a.call(200, "GET", "/bookings/me", renter, nil)["data"].([]any)
	if len(mine) != 1 {
		t.Fatal("renter scope")
	}
	if _, ok := mine[0].(obj)["statusHistory"]; ok {
		t.Fatal("history is detail only")
	}
	a.call(403, "PATCH", receipt+"/status?status=CONFIRMED", renter, nil)
	for i := range responses {
		wg.Go(func() { responses[i] = a.request("PATCH", receipt+"/status?status=CONFIRMED", owner, nil, "") })
	}
	wg.Wait()
	wins := 0
	for _, w := range responses {
		if w.Code == 200 {
			wins++
		} else if w.Code != 409 {
			t.Fatalf("transition got %d", w.Code)
		}
	}
	if wins != 1 {
		t.Fatal("transition winner count")
	}
	detail := a.call(200, "GET", receipt, renter, nil)
	if detail["pickupInstructions"] != "original" || detail["paymentStatus"] != "UNPAID" || len(detail["statusHistory"].([]any)) != 2 || detail["canCancel"] != true || detail["historicalDetailsAvailable"] != true || detail["renterName"] != "Renter" {
		t.Fatal("receipt, history or payment state")
	}
	a.call(200, "GET", receipt, owner, nil)
	a.call(200, "GET", "/owner/calendar", owner, nil)
	a.call(200, "GET", "/owner/bookings?listingId="+id, owner, nil)
	a.call(200, "GET", "/owner/bookings?status=CONFIRMED", owner, nil)
	for _, endpoint := range []string{"/owner/dashboard", "/owner/analytics"} {
		o := a.call(200, "GET", endpoint, owner, nil)["financialSummary"].(obj)
		if o["outstandingAmount"] != 200.02 || o["collectedAmount"] != nil {
			t.Fatal("payment inference")
		}
	}
	a.call(200, "PATCH", receipt+"/status?status=CANCELLED", renter, nil)
	a.call(400, "DELETE", path, owner, nil)
	extra := a.call(200, "POST", "/agencies", other, obj{"name": "Other"})
	draft := a.call(200, "POST", "/bikes", other, obj{"agencyId": extra["id"], "status": "INACTIVE"})
	a.call(204, "DELETE", "/bikes/"+draft["id"].(string), other, nil)
	a.call(204, "DELETE", "/agencies/me", other, nil)

	writer := &sink{err: context.DeadlineExceeded}
	if err := drain(ctx, db, writer); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("uncertain send")
	}
	if err := drain(ctx, db, writer); err != nil || len(writer.records) != 1 {
		t.Fatal("another send skipped an uncertain lease")
	}
	first := string(writer.records[0].Headers[1].Value)
	if _, err := db.Exec(ctx, "UPDATE rental_schema.outbox_events SET lease_until=now() WHERE id=$1", first); err != nil {
		t.Fatal(err)
	}
	writer = &sink{err: errors.New("broker unavailable")}
	if err := drain(ctx, db, writer); !errors.Is(err, writer.err) {
		t.Fatal("delivery failure handling")
	}
	writer.err = nil
	if err := drain(ctx, db, writer); err != nil {
		t.Fatal(err)
	}
	if len(writer.records) < 2 || string(writer.records[1].Headers[1].Value) != first {
		t.Fatal("retry lost EventID")
	}
	counts := map[string]int{}
	for _, msg := range writer.records[1:] {
		if !strings.HasPrefix(msg.Topic, "rental.") || len(msg.Headers) != 2 {
			t.Fatal("Kafka envelope")
		}
		var fields map[string]string
		if err := json.Unmarshal(msg.Value, &fields); err != nil {
			t.Fatal(err)
		}
		if fields["bookingId"] == bookingID {
			counts[fields["newStatus"]]++
		}
	}
	if counts[""] != 1 || counts["CONFIRMED"] != 1 || counts["CANCELLED"] != 1 {
		t.Fatal("outbox event count")
	}
}

func TestRenderConfiguration(t *testing.T) {
	t.Setenv("DATABASE_URL", "")
	t.Setenv("SPRING_DATASOURCE_URL", "jdbc:postgresql://db.example.invalid/rental_db?sslmode=verify-full")
	t.Setenv("SPRING_DATASOURCE_USERNAME", "fixture")
	t.Setenv("SPRING_DATASOURCE_PASSWORD", "test-only")
	cfg, err := databaseConfig(true)
	if err != nil || cfg.MaxConns != 3 || cfg.ConnConfig.User != "fixture" ||
		cfg.ConnConfig.TLSConfig == nil || cfg.ConnConfig.TLSConfig.InsecureSkipVerify ||
		cfg.ConnConfig.TLSConfig.ServerName != "db.example.invalid" {
		t.Fatal("JDBC TLS configuration")
	}
	t.Setenv("DATABASE_URL", "postgresql://postgres:5432/rental_db?sslmode=disable")
	t.Setenv("PGUSER", "other-fixture")
	t.Setenv("PGPASSWORD", "test-only")
	cfg, err = databaseConfig(false)
	if err != nil || cfg.MaxConns != 5 || cfg.ConnConfig.User != "other-fixture" || cfg.ConnConfig.Host != "postgres" {
		t.Fatal("DATABASE_URL must take precedence over JDBC")
	}
	t.Setenv("KAFKA_SECURITY_PROTOCOL", "")
	t.Setenv("KAFKA_CA_PEM", "")
	t.Setenv("KAFKA_USERNAME", "fixture")
	t.Setenv("KAFKA_PASSWORD", "test-only")
	t.Setenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-256")
	transport, err := kafkaTransport(true)
	if err != nil || transport.TLS == nil || transport.TLS.InsecureSkipVerify || transport.SASL == nil || transport.SASL.Name() != "SCRAM-SHA-256" {
		t.Fatal("Render Kafka configuration")
	}
	t.Setenv("CORS_ORIGINS", "https://frontend.example.invalid")
	req := httptest.NewRequest("OPTIONS", "/api/v1/rent/bikes", nil)
	req.Header.Set("Origin", "https://frontend.example.invalid")
	w := httptest.NewRecorder()
	routes(nil, testKey, true).ServeHTTP(w, req)
	if w.Code != 204 || !strings.Contains(w.Header().Get("Access-Control-Allow-Methods"), "PATCH") {
		t.Fatal("CORS preflight")
	}
}
