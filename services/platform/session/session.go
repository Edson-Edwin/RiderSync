// Package session checks that auth still recognizes a locally verified bearer.
package session

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

var client = &http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// Status returns 200 for the expected account, 401 for revoked credentials,
// and 503 when the session authority could not be reached or understood.
func Status(ctx context.Context, authorization, expected string) int {
	if authorization == "" || expected == "" {
		return http.StatusUnauthorized
	}
	base := os.Getenv("AUTH_SERVICE_URL")
	if base == "" {
		base = "http://auth-service:8081"
	}
	origin, err := url.Parse(base)
	if err != nil || origin.Hostname() == "" || origin.User != nil || origin.RawQuery != "" || origin.Fragment != "" {
		return http.StatusServiceUnavailable
	}
	host := origin.Hostname()
	ip := net.ParseIP(host)
	internal := (ip != nil && ip.IsLoopback()) || (ip == nil && !strings.ContainsAny(host, ".:"))
	if origin.Scheme != "https" && !(origin.Scheme == "http" && internal) {
		return http.StatusServiceUnavailable
	}
	endpoint := origin.JoinPath("api/v1/auth/session-identity")
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return http.StatusServiceUnavailable
	}
	request.Header.Set("Authorization", authorization)
	response, err := client.Do(request)
	if err != nil {
		return http.StatusServiceUnavailable
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusForbidden, http.StatusUnauthorized:
		return http.StatusUnauthorized
	case http.StatusOK:
	default:
		return http.StatusServiceUnavailable
	}
	var account struct {
		UserID string `json:"user_id"`
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 4097))
	if err != nil || len(data) > 4096 || json.Unmarshal(data, &account) != nil || account.UserID == "" {
		return http.StatusServiceUnavailable
	}
	if account.UserID != expected {
		return http.StatusUnauthorized
	}
	return http.StatusOK
}
