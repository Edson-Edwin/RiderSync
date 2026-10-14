package main

import (
	"bytes"
	"encoding/json"
	"github.com/ridersync/platform"
	"io"
	"net/http"
	"net/url"
	"strings"
)

// All GPS routes require membership, including read-only nearby queries.
func gpsProtected(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if verifyJWTAndGetUserID(r.Header.Get("Authorization")) == "" {
			http.Error(w, "Unauthorized", 401)
			return
		}
		ride := r.URL.Query().Get("ride_id")
		if strings.HasPrefix(r.URL.Path, "/api/v1/gps/ride/") {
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
