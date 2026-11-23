package platform

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const RideSharingGrantHeader = "X-Ride-Sharing-Grant"

var ErrSharingDenied = errors.New("active ride sharing consent required")

type LocationSender struct {
	UserID    string    `json:"user_id"`
	GrantID   string    `json:"grant_id"`
	ExpiresAt time.Time `json:"expires_at"`
}

func (s LocationSender) Allows(grant string, now time.Time) bool {
	return grant != "" && grant == s.GrantID && now.Before(s.ExpiresAt)
}

func CheckRideLocationGrant(ctx context.Context, client *http.Client, service, auth, ride, grant string) error {
	if len(grant) != 36 {
		return ErrSharingDenied
	}
	resp, err := sharingRequest(ctx, client, service, auth, ride, url.PathEscape(grant))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		return errors.New("unexpected sharing authorization response")
	}
	return nil
}

func RideLocationSenders(ctx context.Context, client *http.Client, service, auth, ride string) (map[string]LocationSender, error) {
	resp, err := sharingRequest(ctx, client, service, auth, ride, "senders")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("unexpected sharing roster response")
	}
	var senders []LocationSender
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&senders); err != nil {
		return nil, err
	}
	allowed := make(map[string]LocationSender, len(senders))
	for _, sender := range senders {
		allowed[sender.UserID] = sender
	}
	return allowed, nil
}

func sharingRequest(ctx context.Context, client *http.Client, service, auth, ride, path string) (*http.Response, error) {
	endpoint := strings.TrimRight(service, "/") + "/api/v1/rides/" + url.PathEscape(ride) + "/group-sharing/" + path
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", auth)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnauthorized ||
		resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusNotFound {
		resp.Body.Close()
		return nil, ErrSharingDenied
	}
	return resp, nil
}
