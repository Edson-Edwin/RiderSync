package main

import (
	"context"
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
	handler := withAuth(func(w http.ResponseWriter, r *http.Request) {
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
