package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"github.com/ridersync/platform"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// All GPS routes require membership, including read-only nearby queries.
func gpsProtected(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if verifyJWTAndGetUserID(r.Header.Get("Authorization")) == "" {
			http.Error(w, "Unauthorized", 401)
			return
		}
		ride := r.URL.Query().Get("ride_id")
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
		if r.URL.Path == "/api/v1/gps/location" && r.Method == http.MethodPost {
			err := platform.CheckRideLocationGrant(r.Context(), httpClient, gpsRideService(), r.Header.Get("Authorization"), ride, r.Header.Get(platform.RideSharingGrantHeader))
			if err != nil {
				writeGPSConsentError(w, err)
				return
			}
			next(w, r)
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, gpsRideService()+"/api/v1/rides/"+url.PathEscape(ride)+"/membership", nil)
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

func gpsRideService() string {
	return strings.TrimRight(platform.Env("RIDE_SERVICE_URL", "http://ride-service:8082"), "/")
}

func writeGPSConsentError(w http.ResponseWriter, err error) {
	if errors.Is(err, platform.ErrSharingDenied) {
		http.Error(w, "Active ride sharing required", 403)
		return
	}
	http.Error(w, "Sharing consent unavailable", 503)
}

func consentedGPSPositions(w http.ResponseWriter, r *http.Request, ride string, positions []LocationUpdate) ([]LocationUpdate, bool) {
	senders, err := platform.RideLocationSenders(r.Context(), httpClient, gpsRideService(), r.Header.Get("Authorization"), ride)
	if err != nil {
		writeGPSConsentError(w, err)
		return nil, false
	}
	return filterGPSPositions(positions, senders), true
}

func filterGPSPositions(positions []LocationUpdate, senders map[string]platform.LocationSender) []LocationUpdate {
	active := positions[:0]
	now := time.Now()
	for _, position := range positions {
		if senders[position.UserID].Allows(position.GrantID, now) && position.SpeedKmh != -1 {
			position.GrantID = ""
			active = append(active, position)
		}
	}
	return active
}
