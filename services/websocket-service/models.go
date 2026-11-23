package main

import (
	"time"

	jwt "github.com/golang-jwt/jwt/v5"
)

type LocationBroadcast struct {
	SharingRemaining *float64  `json:"sharing_remaining_seconds,omitempty"`
	GrantID          string    `json:"sharing_grant,omitempty"`
	AgeSeconds       float64   `json:"age_seconds,omitempty"`
	Offline          bool      `json:"offline,omitempty"`
	Accuracy         *float64  `json:"accuracy,omitempty"`
	RideID           string    `json:"ride_id"`
	UserID           string    `json:"user_id"`
	Latitude         float64   `json:"latitude"`
	Longitude        float64   `json:"longitude"`
	SpeedKmh         float64   `json:"speed_kmh"`
	Heading          float64   `json:"heading"`
	Timestamp        time.Time `json:"timestamp"`
}

type AuthClaims struct {
	UserID string `json:"user_id"`
	jwt.RegisteredClaims
}

type SSEClient struct {
	id    string
	ride  string
	user  string
	ch    chan LocationBroadcast
	close func()
}

// Stops win ties, and equal-time coordinate changes still advance live state.
// Client timestamps have millisecond precision, so timestamps alone cannot
// distinguish every valid update received in the same millisecond.
func isNewerLocation(msg, old LocationBroadcast) bool {
	if msg.Timestamp.Before(old.Timestamp) {
		return false
	}
	if msg.Timestamp.After(old.Timestamp) {
		return true
	}
	if old.SpeedKmh == -1 {
		return false
	}
	return msg.SpeedKmh != old.SpeedKmh || msg.Latitude != old.Latitude || msg.Longitude != old.Longitude || msg.Heading != old.Heading
}
