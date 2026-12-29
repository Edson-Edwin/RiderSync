package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/ridersync/platform"
	"golang.org/x/sync/singleflight"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// All GPS routes require membership, including read-only nearby queries.
func gpsProtected(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		viewer := verifyJWTAndGetUserID(r.Header.Get("Authorization"))
		if viewer == "" {
			http.Error(w, "Unauthorized", 401)
			return
		}
		ride := r.URL.Query().Get("ride_id")
		if strings.HasPrefix(r.URL.Path, "/api/v1/gps/ride/") {
			if r.Method != http.MethodGet {
				http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
				return
			}
			ride = strings.TrimPrefix(r.URL.Path, "/api/v1/gps/ride/")
		}
		if r.Method == http.MethodPost {
			data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4096))
			if err != nil {
				http.Error(w, "Request too large", 413)
				return
			}
			r.Body = io.NopCloser(bytes.NewReader(data))
			var payload struct {
				RideID string `json:"ride_id"`
			}
			if json.Unmarshal(data, &payload) != nil {
				http.Error(w, "Invalid JSON", 400)
				return
			}
			ride = payload.RideID
		}
		if ride == "" {
			http.Error(w, "ride_id required", 400)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/v1/gps/ride/") || r.URL.Path == "/api/v1/gps/nearby" {
			roster, err := currentRoster(r.Context(), ride, r.Header.Get("Authorization"))
			if errors.Is(err, errAccessDenied) || (err == nil && !roster[viewer]) {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			if err != nil {
				http.Error(w, "Membership unavailable", http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			next(w, r.WithContext(context.WithValue(r.Context(), rosterKey{}, roster)))
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, platform.Env("RIDE_SERVICE_URL", "http://ride-service:8082")+"/api/v1/rides/"+url.PathEscape(ride)+"/membership", nil)
		if err != nil {
			http.Error(w, "Membership unavailable", 503)
			return
		}
		req.Header.Set("Authorization", r.Header.Get("Authorization"))
		resp, err := httpClient.Do(req)
		if err != nil {
			http.Error(w, "Membership unavailable", 503)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 500 {
			http.Error(w, "Membership unavailable", 503)
			return
		}
		var member struct {
			Member bool   `json:"member"`
			Status string `json:"status"`
		}
		if resp.StatusCode != 200 {
			http.Error(w, "Forbidden", 403)
			return
		}
		if json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&member) != nil {
			http.Error(w, "Membership unavailable", 503)
			return
		}
		if !member.Member || member.Status != "ACCEPTED" {
			http.Error(w, "Forbidden", 403)
			return
		}
		next(w, r)
	}
}

type rosterKey struct{}

var rosterLookups singleflight.Group
var errAccessDenied = errors.New("membership denied")

// Only share concurrent reads of the same ride under the same session.
// Never retain the roster after the in-flight operation completes.
func currentRoster(ctx context.Context, ride, authorization string) (map[string]bool, error) {
	endpoint := strings.TrimRight(platform.Env("RIDE_SERVICE_URL", "http://ride-service:8082"), "/") + "/api/v1/rides/" + url.PathEscape(ride) + "/tracking-members"
	key := fmt.Sprintf("%s:%x", endpoint, sha256.Sum256([]byte(authorization)))
	result := rosterLookups.DoChan(key, func() (any, error) {
		lookup, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(lookup, http.MethodGet, endpoint, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", authorization)
		resp, err := httpClient.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		switch resp.StatusCode {
		case http.StatusOK:
		case http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound:
			return nil, errAccessDenied
		default:
			return nil, errors.New("roster unavailable")
		}
		var ids []string
		if err := json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&ids); err != nil {
			return nil, err
		}
		roster := make(map[string]bool, len(ids))
		for _, id := range ids {
			roster[id] = true
		}
		return roster, nil
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case response := <-result:
		if response.Err != nil {
			return nil, response.Err
		}
		return response.Val.(map[string]bool), nil
	}
}

func visiblePositions(ctx context.Context, positions []LocationUpdate) []LocationUpdate {
	roster, ok := ctx.Value(rosterKey{}).(map[string]bool)
	if !ok {
		return positions
	} // Internal callers and unwrapped handler tests.
	visible := positions[:0]
	for _, loc := range positions {
		if roster[loc.UserID] {
			visible = append(visible, loc)
		}
	}
	return visible
}
