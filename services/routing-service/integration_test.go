package main

import (
	"context"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/testcontainers/testcontainers-go"
	rediscontainer "github.com/testcontainers/testcontainers-go/modules/redis"
)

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
