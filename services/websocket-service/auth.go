package main

import (
	"context"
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
	cacheKey := rideID + ":" + userID
	if isMember, ok := localMemberCache.Get(cacheKey); useCache && ok {
		if isMember {
			return nil
		}
		return errMembershipDenied
	}

	// 2. Check L2 Cache (Redis)
	if useCache && hub != nil && hub.redisClient != nil {
		pipe := hub.redisClient.Pipeline()
		cachedKey := "ride:" + rideID + ":participants:cached"
		membersKey := "ride:" + rideID + ":participants"

		existsCmd := pipe.Exists(ctx, cachedKey)
		isMemberCmd := pipe.SIsMember(ctx, membersKey, userID)
		_, err := pipe.Exec(ctx)

		// If cached key exists, then our set of participants is valid and loaded
		if err == nil && existsCmd.Val() > 0 {
			isMember := isMemberCmd.Val()
			localMemberCache.Set(cacheKey, isMember, 5*time.Second)
			if isMember {
				return nil
			}
			return errMembershipDenied
		}
	}

	// 3. Singleflight & HTTP Call (Only 1 goroutine executes this per rideID)
	result, err, _ := rideMembershipGroup.Do(fmt.Sprintf("%t:%s", useCache, cacheKey), func() (interface{}, error) {
		endpoint := fmt.Sprintf("%s/api/v1/rides/%s/participants", baseURL, url.PathEscape(rideID))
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

		var participants []struct {
			UserID    string `json:"user_id"`
			UserIDAlt string `json:"userId"`
			Status    string `json:"status"`
		}
		bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))

		if err := json.Unmarshal(bodyBytes, &participants); err != nil {
			log.Printf("decode ride participants error: %v", err)
			return false, fmt.Errorf("decode ride participants: %w", err)
		}

		var memberIDs []interface{}
		isMember := false
		for _, p := range participants {
			pID := strings.TrimSpace(p.UserID)
			if pID == "" {
				pID = strings.TrimSpace(p.UserIDAlt)
			}
			if pID != "" && strings.EqualFold(p.Status, "ACCEPTED") {
				memberIDs = append(memberIDs, pID)
				if strings.EqualFold(pID, strings.TrimSpace(userID)) {
					isMember = true
				}
			}
		}

		// Populate L2 Cache via background context (so we don't tie up request ctx)
		if hub != nil && hub.redisClient != nil {
			bgCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			pipe := hub.redisClient.TxPipeline()
			membersKey := "ride:" + rideID + ":participants"
			pipe.Del(bgCtx, membersKey)
			if len(memberIDs) > 0 {
				pipe.SAdd(bgCtx, membersKey, memberIDs...)
			}
			pipe.Set(bgCtx, "ride:"+rideID+":participants:cached", "1", 15*time.Second)
			pipe.Expire(bgCtx, membersKey, 15*time.Second)
			_, pErr := pipe.Exec(bgCtx)
			if pErr != nil {
				log.Printf("redis pipeline exec error (populating L2 cache): %v", pErr)
			}
		}

		return isMember, nil
	})

	if err != nil {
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
