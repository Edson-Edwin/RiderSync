package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

var errMembershipDenied = errors.New("accepted ride membership required")

func membershipStatus(err error) int {
	if errors.Is(err, errMembershipDenied) {
		return http.StatusForbidden
	}
	return http.StatusServiceUnavailable
}

var membershipClient = &http.Client{Timeout: 15 * time.Second}

func chatIdentity(r *http.Request) string {
	return bearerUserID(r.Header.Get("Authorization"), os.Getenv("JWT_SECRET"))
}

func rideServiceURL() string {
	if base := strings.TrimRight(os.Getenv("RIDE_SERVICE_URL"), "/"); base != "" {
		return base
	}
	return "http://ride-service:8082"
}

func requireRideMember(r *http.Request, userID, rideID string) error {
	_, err := acceptedRideRole(r, userID, rideID)
	return err
}

func acceptedRideRole(r *http.Request, userID, rideID string) (string, error) {
	if userID == "" || strings.TrimSpace(rideID) == "" {
		return "", errMembershipDenied
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, rideServiceURL()+"/api/v1/rides/"+url.PathEscape(rideID)+"/membership", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	resp, err := membershipClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 404 {
		return "", errMembershipDenied
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("membership check returned %d", resp.StatusCode)
	}
	var membership struct {
		Role   string `json:"role"`
		Member bool   `json:"member"`
		Status string `json:"status"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&membership); err != nil {
		return "", err
	}
	if !membership.Member || !strings.EqualFold(membership.Status, "ACCEPTED") {
		return "", errMembershipDenied
	}
	return strings.ToUpper(membership.Role), nil
}

// Fetch only this user's bounded ride page; never enumerate everybody's rooms.
func memberRooms(r *http.Request) ([]ChatRoom, error) {
	query := url.Values{"mineOnly": {"true"}, "limit": {"50"}, "page": {"0"}}
	if page := r.URL.Query().Get("page"); page != "" {
		query.Set("page", page)
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, rideServiceURL()+"/api/v1/rides?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	resp, err := membershipClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("could not fetch user rides")
	}
	var rides []struct {
		ID      string    `json:"id"`
		Title   string    `json:"title"`
		Creator string    `json:"creator_id"`
		Created time.Time `json:"created_at"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&rides); err != nil {
		return nil, err
	}
	rooms := make([]ChatRoom, 0, len(rides))
	for _, ride := range rides {
		rooms = append(rooms, ChatRoom{RideID: ride.ID, CreatorID: ride.Creator, Title: ride.Title, CreatedAt: ride.Created, Status: "ACTIVE"})
	}
	return rooms, nil
}

func fetchRoom(r *http.Request, rideID string) (ChatRoom, error) {
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, rideServiceURL()+"/api/v1/rides/"+url.PathEscape(rideID), nil)
	if err != nil {
		return ChatRoom{}, err
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	resp, err := membershipClient.Do(req)
	if err != nil {
		return ChatRoom{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return ChatRoom{}, errors.New("ride unavailable")
	}
	var ride struct {
		ID      string    `json:"id"`
		Title   string    `json:"title"`
		Creator string    `json:"creator_id"`
		Created time.Time `json:"created_at"`
	}
	err = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&ride)
	return ChatRoom{RideID: ride.ID, Title: ride.Title, CreatorID: ride.Creator, CreatedAt: ride.Created, Status: "ACTIVE"}, err
}
