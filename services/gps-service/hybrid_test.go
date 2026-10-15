package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/ridersync/platform"
)

func TestSharedGPSStateSurvivesReaderRestartAndStop(t *testing.T) {
	redis := miniredis.RunT(t)
	writer := newGPSStore(redis.Addr())
	defer writer.Close()
	ctx := context.Background()
	loc := platform.GPSLocation{UserID: "rider", RideID: "ride", Latitude: 9, Longitude: 76, Timestamp: time.Now().UTC()}
	// Use the shared writer as realtime does, before the HTTP reader exists.
	if err := platform.SaveGPSLocation(ctx, writer.redisClient, loc); err != nil {
		t.Fatal(err)
	}
	reader := newGPSStore(redis.Addr())
	defer reader.Close()
	positions, err := reader.readRidePositions(ctx, "ride")
	if err != nil || len(positions) != 1 {
		t.Fatalf("fresh reader: %v %v", positions, err)
	}
	positions, err = reader.readRidePositions(ctx, "other-ride")
	if err != nil || len(positions) != 0 {
		t.Fatal("cross-ride state leak")
	}
	stop := loc
	stop.SpeedKmh = -1
	stop.Timestamp = stop.Timestamp.Add(time.Second)
	if err := platform.SaveGPSLocation(ctx, writer.redisClient, stop); err != nil {
		t.Fatal(err)
	}
	if err := platform.SaveGPSLocation(ctx, writer.redisClient, loc); err != nil {
		t.Fatal(err)
	}
	loc.Timestamp = stop.Timestamp // equal timestamp cannot override a stop
	if err := platform.SaveGPSLocation(ctx, writer.redisClient, loc); err != nil {
		t.Fatal(err)
	}
	positions, err = reader.readRidePositions(ctx, "ride")
	if err != nil || len(positions) != 0 {
		t.Fatal("delayed frame resurrected sharing")
	}
	redis.FastForward(6 * time.Minute)
	positions, err = reader.readRidePositions(ctx, "ride")
	if err != nil || len(positions) != 0 {
		t.Fatal("expired GPS retained")
	}
	redis.Close()
	if _, err := reader.readRidePositions(ctx, "ride"); err == nil {
		t.Fatal("storage failure hidden")
	}
}

func TestFarOffRouteDistanceIsPositive(t *testing.T) {
	localRideCache.Set("far-route", []Waypoint{{Latitude: 9, Longitude: 76}, {Latitude: 9.1, Longitude: 76.1}}, time.Minute)
	req := httptest.NewRequest("POST", "/api/v1/tracking/check-off-route", bytes.NewBufferString(`{"ride_id":"far-route","latitude":12,"longitude":77}`))
	w := httptest.NewRecorder()
	handleCheckOffRoute(w, req)
	var result CheckOffRouteResponse
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if !result.IsOffRoute || result.DistanceOffRouteM <= 0 {
		t.Fatalf("invalid distance: %+v", result)
	}
}

func TestSharedGPSPrunesGlobalIndexDuringContinuedActivity(t *testing.T) {
	redis := miniredis.RunT(t)
	writer := newGPSStore(redis.Addr())
	defer writer.Close()
	old := platform.GPSLocation{UserID: "expired", RideID: "old-ride", Latitude: 9, Longitude: 76, Timestamp: time.Now().Add(-6 * time.Minute)}
	if err := platform.SaveGPSLocation(context.Background(), writer.redisClient, old); err != nil {
		t.Fatal(err)
	}
	fresh := old
	fresh.UserID = "current"
	fresh.Timestamp = time.Now()
	if err := platform.SaveGPSLocation(context.Background(), writer.redisClient, fresh); err != nil {
		t.Fatal(err)
	}
	if count, err := writer.redisClient.ZCard(context.Background(), "riders:geo").Result(); err != nil || count != 1 {
		t.Fatalf("stale GEO index retained: %d %v", count, err)
	}
}
