package main

import (
	"context"
	"encoding/json"
	"github.com/alicebob/miniredis/v2"
	"github.com/ridersync/platform"
	"testing"
)

func TestRedisTelemetryNeedsNoKafkaAndAcknowledgesSharedGPS(t *testing.T) {
	t.Setenv("TELEMETRY_MODE", "redis")
	t.Setenv("APP_ENV", "production")
	t.Setenv("KAFKA_SECURITY_PROTOCOL", "invalid")
	publisher := configuredTelemetry()
	if publisher.writer != nil {
		t.Fatal("redis mode initialized Kafka")
	}
	// Fixture uses plaintext locally; production rejects this transport separately.
	t.Setenv("APP_ENV", "test")
	redis := miniredis.RunT(t)
	h := newHub(redis.Addr())
	defer h.Close()
	msg := testLocation("hybrid-rider")
	if err := h.Broadcast(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	var stored platform.GPSLocation
	data, err := redis.Get("rider:" + msg.UserID + ":loc")
	if err != nil || json.Unmarshal([]byte(data), &stored) != nil || stored.RideID != msg.RideID {
		t.Fatal("broadcast acknowledged without GPS state")
	}
	for i := 0; i < 2000; i++ {
		if err := publisher.Enqueue(msg); err != nil {
			t.Fatal(err)
		}
	}
	if publisher.Status().Pending != 0 {
		t.Fatal("disabled Kafka accumulated a backlog")
	}
	redis.Close()
	if err := h.Broadcast(context.Background(), msg); err == nil {
		t.Fatal("storage outage falsely acknowledged")
	}
}

func TestRideStreamLimitOnSurvivingReplica(t *testing.T) {
	t.Setenv("WS_MAX_STREAMS_PER_RIDE", "128")
	h := newHub("")
	defer h.Close()
	for _, ride := range []string{"first", "second"} {
		for i := 0; i < 128; i++ {
			if !h.Register(&SSEClient{ride: ride}) {
				t.Fatalf("viewer %d unexpectedly refused", i+1)
			}
		}
		if h.Register(&SSEClient{ride: ride}) {
			t.Fatal("per-ride limit exceeded")
		}
	}
	if h.Register(&SSEClient{ride: "third"}) {
		t.Fatal("instance limit exceeded")
	}
}
