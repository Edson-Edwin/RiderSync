package main

import (
	"errors"
	"math"
	"strings"
	"time"
)

func validateLocationBroadcast(msg *LocationBroadcast, authUserID string) error {
	// Presence is determined by the server, never by an uploaded flag.
	msg.Offline = false
	msg.AgeSeconds = 0
	if strings.TrimSpace(msg.RideID) == "" || len(msg.RideID) > 128 {
		return errors.New("valid ride_id is required")
	}
	if strings.TrimSpace(msg.UserID) == "" || len(msg.UserID) > 128 || msg.UserID != authUserID {
		return errors.New("user_id does not match authenticated user")
	}
	if msg.Accuracy != nil && (math.IsNaN(*msg.Accuracy) || math.IsInf(*msg.Accuracy, 0) || *msg.Accuracy < 0 || *msg.Accuracy > 100000) {
		return errors.New("invalid GPS accuracy")
	}
	for _, value := range []float64{msg.Latitude, msg.Longitude, msg.SpeedKmh, msg.Heading} {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return errors.New("telemetry values must be finite")
		}
	}
	if math.Abs(msg.Latitude) > 90 || math.Abs(msg.Longitude) > 180 {
		return errors.New("coordinates out of range")
	}
	if msg.SpeedKmh < 0 && msg.SpeedKmh != -1 {
		return errors.New("invalid speed")
	}
	now := time.Now().UTC()
	if msg.Timestamp.IsZero() {
		msg.Timestamp = now
	}
	if now.Sub(msg.Timestamp) > locationTTL {
		return errors.New("stale location payload")
	}
	if msg.Timestamp.After(now.Add(5 * time.Second)) {
		return errors.New("future location timestamp")
	}
	if msg.Timestamp.After(now) {
		msg.Timestamp = now
	}
	msg.Heading = math.Mod(math.Mod(msg.Heading, 360)+360, 360)
	return nil
}
