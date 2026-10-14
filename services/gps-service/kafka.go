package main

import (
	"context"
	"encoding/json"
	"log"
	"math"
	"time"

	"github.com/ridersync/platform"
	"github.com/segmentio/kafka-go"
)

type locationReader interface {
	FetchMessage(context.Context) (kafka.Message, error)
	CommitMessages(context.Context, ...kafka.Message) error
}

func startKafkaConsumer(ctx context.Context) {
	dialer, err := platform.Dialer()
	if err != nil {
		log.Fatal(err)
	}
	reader := kafka.NewReader(kafka.ReaderConfig{Brokers: platform.Brokers(), Dialer: dialer, Topic: platform.Env("TELEMETRY_TOPIC", "ride-telemetry"), GroupID: "gps-service-geo-engine", MinBytes: 1, MaxBytes: 64 << 10, MaxWait: 500 * time.Millisecond, CommitInterval: 0})
	defer reader.Close()
	consumeLocations(ctx, reader, store.SaveLocation)
}
func consumeLocations(ctx context.Context, reader locationReader, save func(context.Context, LocationUpdate) error) {
	for ctx.Err() == nil {
		m, err := reader.FetchMessage(ctx)
		if err != nil {
			if !platform.Sleep(ctx, time.Second) {
				return
			}
			continue
		}
		var loc LocationUpdate
		// Telemetry is latest state, not an audit log. Discard expired/invalid events
		// after downtime instead of making old locations appear live again.
		valid := json.Unmarshal(m.Value, &loc) == nil && loc.UserID != "" && loc.RideID != "" && !loc.Timestamp.IsZero() && time.Since(loc.Timestamp) < 5*time.Minute && !loc.Timestamp.After(time.Now().Add(30*time.Second)) && !math.IsNaN(loc.Latitude) && !math.IsNaN(loc.Longitude) && math.Abs(loc.Latitude) <= 90 && math.Abs(loc.Longitude) <= 180
		if valid {
			for {
				saveCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
				err = save(saveCtx, loc)
				cancel()
				if err == nil {
					break
				}
				if !platform.Sleep(ctx, time.Second) {
					return
				}
			}
		}
		if !platform.Commit(ctx, reader, m) {
			return
		}
	}
}
