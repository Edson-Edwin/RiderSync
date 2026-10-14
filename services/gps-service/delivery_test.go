package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/segmentio/kafka-go"
	"testing"
	"time"
)

type gpsReader struct {
	message kafka.Message
	commits int
	fetches int
	cancel  context.CancelFunc
}

func (r *gpsReader) FetchMessage(ctx context.Context) (kafka.Message, error) {
	r.fetches++
	return r.message, nil
}
func (r *gpsReader) CommitMessages(ctx context.Context, msgs ...kafka.Message) error {
	r.commits++
	r.cancel()
	return nil
}
func TestGPSCommitsOnlyAfterSave(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	data, _ := json.Marshal(LocationUpdate{UserID: "rider", RideID: "ride", Latitude: 10, Longitude: 20, Timestamp: time.Now()})
	reader := &gpsReader{message: kafka.Message{Value: data}, cancel: cancel}
	attempts := 0
	consumeLocations(ctx, reader, func(context.Context, LocationUpdate) error {
		attempts++
		if reader.commits != 0 {
			t.Fatal("committed before storage ack")
		}
		if attempts == 1 {
			return errors.New("temporary storage failure")
		}
		return nil
	})
	if attempts != 2 || reader.fetches != 1 || reader.commits != 1 {
		t.Fatalf("attempts=%d fetches=%d commits=%d", attempts, reader.fetches, reader.commits)
	}
}
func TestGPSDiscardsExpiredTelemetry(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	data, _ := json.Marshal(LocationUpdate{UserID: "rider", RideID: "ride", Timestamp: time.Now().Add(-time.Hour)})
	reader := &gpsReader{message: kafka.Message{Value: data}, cancel: cancel}
	consumeLocations(ctx, reader, func(context.Context, LocationUpdate) error { t.Fatal("stale telemetry saved"); return nil })
	if reader.commits != 1 {
		t.Fatal("expired message not committed")
	}
}
