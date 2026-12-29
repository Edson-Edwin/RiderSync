package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"time"

	"github.com/ridersync/platform"
)

// Forward only known ingest fields. Session metadata stays out of GPS reads.
type locationUpload struct {
	LocationUpdate
	Accuracy *float64 `json:"accuracy,omitempty"`
	Session  string   `json:"sharing_session,omitempty"`
	Start    bool     `json:"start_sharing,omitempty"`
}

var realtimeClient = &http.Client{
	Timeout:       2 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func broadcastEndpoint() string {
	origin, err := url.Parse(os.Getenv("REALTIME_URL"))
	if err != nil || origin.Hostname() == "" || origin.User != nil ||
		(origin.Scheme != "https" && (platform.Hosted() || origin.Scheme != "http")) ||
		(origin.Path != "" && origin.Path != "/") || origin.RawQuery != "" ||
		origin.ForceQuery || origin.Fragment != "" || origin.RawPath != "" {
		return ""
	}
	origin.Path = "/api/v1/ws/broadcast"
	return origin.String()
}

// Only realtime can order a fix relative to a stop. Preserve the original
// observation time and let realtime validate it under the same bearer.
func forwardPosition(ctx context.Context, authorization string, input locationUpload) int {
	endpoint := broadcastEndpoint()
	if endpoint == "" {
		return http.StatusServiceUnavailable
	}
	body, err := json.Marshal(input)
	if err != nil {
		return http.StatusBadRequest
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return http.StatusServiceUnavailable
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", authorization)
	resp, err := realtimeClient.Do(req)
	if err != nil {
		return http.StatusServiceUnavailable
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusBadRequest, http.StatusUnauthorized, http.StatusForbidden, http.StatusConflict, http.StatusTooManyRequests:
		return resp.StatusCode
	case http.StatusOK:
	default:
		return http.StatusServiceUnavailable
	}
	var ack struct {
		Status      string `json:"status"`
		RideID      string `json:"ride_id"`
		UserID      string `json:"user_id"`
		Distributed bool   `json:"distributed"`
		Persisted   bool   `json:"gps_persisted"`
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	if err != nil || len(raw) > 4096 || json.Unmarshal(raw, &ack) != nil ||
		ack.Status != "broadcasted" || !ack.Distributed || !ack.Persisted ||
		ack.RideID != input.RideID || ack.UserID != input.UserID {
		return http.StatusServiceUnavailable
	}
	return http.StatusOK
}
