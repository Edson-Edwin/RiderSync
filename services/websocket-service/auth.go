package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	jwt "github.com/golang-jwt/jwt/v5"
	"golang.org/x/sync/singleflight"
)

func extractBearerToken(r *http.Request) string {
	authorization := strings.TrimSpace(r.Header.Get("Authorization"))
	if authorization == "" {
		// Fallback for SSE EventSource which cannot send headers easily
		token := r.URL.Query().Get("token")
		if token != "" {
			return token
		}
		return ""
	}
	parts := strings.SplitN(authorization, " ", 2)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	return strings.TrimSpace(parts[1])
}

func parseAuthToken(token string) (AuthClaims, error) {
	if strings.TrimSpace(token) == "" {
		return AuthClaims{}, errors.New("missing bearer token")
	}
	claims := &AuthClaims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(token *jwt.Token) (interface{}, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", token.Header["alg"])
		}
		return []byte(getConfig().JWTSecret), nil
	}, jwt.WithValidMethods([]string{"HS256", "HS384", "HS512"}), jwt.WithExpirationRequired())
	if err != nil || !parsed.Valid {
		return AuthClaims{}, errors.New("invalid bearer token")
	}
	if strings.TrimSpace(claims.UserID) == "" {
		claims.UserID = strings.TrimSpace(claims.Subject)
	}
	if strings.TrimSpace(claims.UserID) == "" {
		return AuthClaims{}, errors.New("token missing user_id claim")
	}
	if claims.ExpiresAt != nil && time.Until(claims.ExpiresAt.Time) <= 0 {
		return AuthClaims{}, errors.New("token expired")
	}
	return *claims, nil
}

var errMembershipDenied = errors.New("accepted ride membership required")

func membershipStatus(err error) int {
	if errors.Is(err, errMembershipDenied) {
		return http.StatusForbidden
	}
	return http.StatusServiceUnavailable
}

var (
	rideMembershipGroup singleflight.Group
	httpClient          = &http.Client{Timeout: 15 * time.Second}
)

// Retained coordinates require a current roster. A removed/deleted rider must
// not become visible again merely because their last fix remains in Redis.
func trackingMembers(ctx context.Context, ride string) (map[string]bool, error) {
	endpoint := strings.TrimRight(getConfig().RideServiceURL, "/") + "/api/v1/rides/" + url.PathEscape(ride) + "/tracking-members"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+extractBearerTokenFromContext(ctx))
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 404 {
		return nil, errMembershipDenied
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("tracking roster unavailable: %d", resp.StatusCode)
	}
	var ids []string
	if err := json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&ids); err != nil {
		return nil, err
	}
	members := make(map[string]bool, len(ids))
	for _, id := range ids {
		members[id] = true
	}
	return members, nil
}

func verifyRideMembership(ctx context.Context, userID string, rideID string) error {
	return checkRideMembership(ctx, userID, rideID, true)
}
func checkRideMembership(ctx context.Context, userID string, rideID string, useCache bool) error {
	if strings.TrimSpace(userID) == "" {
		return errors.New("missing authenticated user")
	}
	if strings.TrimSpace(rideID) == "" {
		return errors.New("ride_id is required")
	}
	baseURL := strings.TrimSpace(getConfig().RideServiceURL)
	if baseURL == "" {
		return errors.New("ride membership service is not configured")
	}

	// 1. Check L1 Cache
	// Two credentials for the same rider may have different revocation
	// status. Never reuse one session's grant for a different session.
	digest := sha256.Sum256([]byte(extractBearerTokenFromContext(ctx)))
	cacheKey := fmt.Sprintf("%q:%q:%x", rideID, userID, digest)
	if isMember, ok := localMemberCache.Get(cacheKey); useCache && ok {
		if isMember {
			return nil
		}
		return errMembershipDenied
	}

	// 3. Singleflight & HTTP Call (Coalesce only the same caller and ride)
	lookup := func() (interface{}, error) {
		endpoint := fmt.Sprintf("%s/api/v1/rides/%s/membership", baseURL, url.PathEscape(rideID))
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return false, fmt.Errorf("create membership request: %w", err)
		}
		req.Header.Set("Authorization", "Bearer "+extractBearerTokenFromContext(ctx))

		resp, err := httpClient.Do(req)
		if err != nil {
			return false, fmt.Errorf("fetch ride participants: %w", err)
		}
		defer resp.Body.Close()

		if resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 404 {
			return false, errMembershipDenied
		}
		if resp.StatusCode != http.StatusOK {
			log.Printf("ride membership verification failed: status=%d", resp.StatusCode)
			return false, fmt.Errorf("ride membership verification failed: %s", http.StatusText(resp.StatusCode))
		}

		var membership struct {
			Member bool   `json:"member"`
			Status string `json:"status"`
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&membership); err != nil {
			return false, fmt.Errorf("decode ride membership: %w", err)
		}
		isMember := membership.Member && strings.EqualFold(membership.Status, "ACCEPTED")

		return isMember, nil
	}
	var result any
	var err error
	if useCache {
		result, err, _ = rideMembershipGroup.Do(cacheKey, lookup)
	} else {
		// A check following a revocation must begin after the observed fence.
		result, err = lookup()
	}

	if err != nil {
		if errors.Is(err, errMembershipDenied) {
			localMemberCache.Set(cacheKey, false, 5*time.Second)
		}
		return err
	}

	isMember := result.(bool)
	// Update L1 Cache for the current user
	localMemberCache.Set(cacheKey, isMember, 5*time.Second)

	if isMember {
		return nil
	}
	return errMembershipDenied
}

func extractBearerTokenFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	if v := ctx.Value(contextKey("bearer_token")); v != nil {
		if token, ok := v.(string); ok {
			return token
		}
	}
	return ""
}

type contextKey string

func withBearerToken(ctx context.Context, token string) context.Context {
	return context.WithValue(ctx, contextKey("bearer_token"), token)
}
