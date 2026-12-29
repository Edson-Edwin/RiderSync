package main

import (
	"time"

	jwt "github.com/golang-jwt/jwt/v5"
)

type LocationBroadcast struct {
	// Ingest metadata must never be sent to viewers.
	session    string
	start      bool
	AgeSeconds float64   `json:"age_seconds,omitempty"`
	Offline    bool      `json:"offline,omitempty"`
	Accuracy   *float64  `json:"accuracy,omitempty"`
	RideID     string    `json:"ride_id"`
	UserID     string    `json:"user_id"`
	Latitude   float64   `json:"latitude"`
	Longitude  float64   `json:"longitude"`
	SpeedKmh   float64   `json:"speed_kmh"`
	Heading    float64   `json:"heading"`
	Timestamp  time.Time `json:"timestamp"`
}

type AuthClaims struct {
	UserID string `json:"user_id"`
	jwt.RegisteredClaims
}

type SSEClient struct {
	user   string
	opened time.Time
	ride   string
	ch     chan LocationBroadcast
	close  func()
}

// Stops win ties, and equal-time coordinate changes still advance live state.
// Client timestamps have millisecond precision, so timestamps alone cannot
// distinguish every valid update received in the same millisecond.
func isNewerLocation(msg, old LocationBroadcast) bool {
	// Redis orders observations by microsecond. Stops must win the same ties here.
	if msg.Timestamp.UnixMicro() < old.Timestamp.UnixMicro() {
		return false
	}
	if msg.Timestamp.UnixMicro() > old.Timestamp.UnixMicro() {
		return true
	}
	if old.SpeedKmh == -1 {
		return false
	}
	return (msg.Accuracy == nil) != (old.Accuracy == nil) || (msg.Accuracy != nil && *msg.Accuracy != *old.Accuracy) || msg.SpeedKmh != old.SpeedKmh || msg.Latitude != old.Latitude || msg.Longitude != old.Longitude || msg.Heading != old.Heading
}
