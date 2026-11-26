package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/testcontainers/testcontainers-go"
	rediscontainer "github.com/testcontainers/testcontainers-go/modules/redis"
	"net/http"
	"net/http/httptest"
)

func TestIntegration_RateLimiter(t *testing.T) {
	jwtSecret = testAuthSecret
	token := validAuthToken(t, "rider-1", time.Now().Add(time.Hour))
	ctx := context.Background()

	// Spin up Redis container
	redisC, err := rediscontainer.RunContainer(ctx, testcontainers.WithImage("redis:7-alpine"))
	if err != nil {
		t.Fatalf("failed to start container: %s", err)
	}
	defer redisC.Terminate(ctx)

	addr, _ := redisC.Endpoint(ctx, "")
	rdb = redis.NewClient(&redis.Options{Addr: addr})
	defer rdb.Close()

	// Setup a mock handler using the rate limiter middleware
	handler := withOptionalAuth(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	// Make 100 fast requests
	for i := 1; i <= 100; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/routing/calculate-route", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)

		if w.Result().StatusCode != http.StatusOK {
			t.Fatalf("Expected OK for request %d, got %d", i, w.Result().StatusCode)
		}
	}

	// Make the 101st request (should fail)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/routing/calculate-route", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, req)

	if w.Result().StatusCode != http.StatusTooManyRequests {
		t.Fatalf("Expected 429 Too Many Requests for 101st request, got %d", w.Result().StatusCode)
	}
}

func TestIntegration_RedisCache(t *testing.T) {
	ctx := context.Background()

	// Spin up Redis container
	redisC, err := rediscontainer.RunContainer(ctx, testcontainers.WithImage("redis:7-alpine"))
	if err != nil {
		t.Fatalf("failed to start container: %s", err)
	}
	defer func() {
		if err := redisC.Terminate(ctx); err != nil {
			t.Fatalf("failed to terminate container: %s", err)
		}
	}()

	// Get connection string (we actually just need the endpoint)
	_, err = redisC.ConnectionString(ctx)
	if err != nil {
		t.Fatalf("failed to get connection string: %s", err)
	}

	// Initialize the global rdb client used by main.go
	// uri is in format redis://host:port, we just need host:port
	// The container module returns "redis://host:port", so let's parse it
	addr, err := redisC.Endpoint(ctx, "")
	if err != nil {
		t.Fatalf("failed to get endpoint: %s", err)
	}

	rdb = redis.NewClient(&redis.Options{
		Addr: addr,
	})
	defer rdb.Close()

	// Test writing to and reading from Redis
	err = rdb.Set(ctx, "route:test_hash", `{"status":"cached"}`, 1*time.Minute).Err()
	if err != nil {
		t.Fatalf("Failed to write to Redis: %v", err)
	}

	val, err := rdb.Get(ctx, "route:test_hash").Result()
	if err != nil {
		t.Fatalf("Failed to read from Redis: %v", err)
	}

	if val != `{"status":"cached"}` {
		t.Errorf("Expected cached value, got %s", val)
	}
}

func TestIntegration_SearchCancelsUpstreamWithClient(t *testing.T) {
	ctx := context.Background()
	redisC, err := rediscontainer.RunContainer(ctx, testcontainers.WithImage("redis:7-alpine"))
	if err != nil {
		t.Fatal(err)
	}
	defer redisC.Terminate(ctx)
	addr, err := redisC.Endpoint(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	previousRedis, previousPhoton := rdb, photonBaseURL
	rdb = redis.NewClient(&redis.Options{Addr: addr, ContextTimeoutEnabled: true})
	defer func() { rdb.Close(); rdb, photonBaseURL = previousRedis, previousPhoton }()

	entered, cancelled := make(chan struct{}), make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		<-r.Context().Done()
		close(cancelled)
	}))
	defer upstream.Close()
	photonBaseURL = upstream.URL
	requestContext, cancel := context.WithCancel(ctx)
	defer cancel()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/geocoding/search?q=cancel-test", nil).WithContext(requestContext)
	finished := make(chan struct{})
	go func() { defer close(finished); handleSearch(httptest.NewRecorder(), req) }()
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("search never reached provider")
	}
	cancel()
	for _, done := range []<-chan struct{}{cancelled, finished} {
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Fatal("disconnected client left a provider request running")
		}
	}
}

func TestIntegration_RouteInstructionsCoverEveryLegAndFallbackIsExplicit(t *testing.T) {
	ctx := context.Background()
	redisC, err := rediscontainer.RunContainer(ctx, testcontainers.WithImage("redis:7-alpine"))
	if err != nil {
		t.Fatal(err)
	}
	defer redisC.Terminate(ctx)
	addr, err := redisC.Endpoint(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	oldRedis, oldOSRM := rdb, osrmBaseURL
	rdb = redis.NewClient(&redis.Options{Addr: addr})
	defer func() { rdb.Close(); rdb = oldRedis; osrmBaseURL = oldOSRM }()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"code":"Ok","routes":[{"distance":220,"duration":90,"geometry":{"type":"LineString","coordinates":[[76,9],[76.001,9],[76.002,9]]},"legs":[{"steps":[{"name":"Start road","distance":110,"duration":30,"maneuver":{"type":"depart","location":[76,9]}},{"name":"Checkpoint","maneuver":{"type":"arrive","location":[76.001,9]}}]},{"steps":[{"name":"Finish road","distance":110,"duration":60,"maneuver":{"type":"depart","location":[76.001,9]}},{"name":"Destination","maneuver":{"type":"arrive","location":[76.002,9]}}]}]}]}`))
	}))
	defer upstream.Close()
	osrmBaseURL = upstream.URL
	body := `{"waypoints":[{"latitude":9,"longitude":76},{"latitude":9,"longitude":76.001},{"latitude":9,"longitude":76.002}],"vehicle_profile":"motorcycle"}`
	call := func() FrontendRouteResponse {
		w := httptest.NewRecorder()
		handleCalculateRoute(w, httptest.NewRequest("POST", "/api/v1/routing/calculate-route", strings.NewReader(body)))
		if w.Code != 200 {
			t.Fatalf("route: %d %s", w.Code, w.Body.String())
		}
		var result FrontendRouteResponse
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	result := call()
	if result.Approximate || result.DurationSeconds != 90 || len(result.Instructions) != 4 || result.Instructions[0].Interval[1] != 1 || result.Instructions[2].Interval[0] != 1 || result.Instructions[2].Interval[1] != 2 {
		t.Fatalf("lost route legs: %+v", result)
	}
	rdb.FlushDB(ctx)
	upstream.Close()
	result = call()
	if !result.Approximate {
		t.Fatal("straight-line fallback must be explicitly marked approximate")
	}
}
