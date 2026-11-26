package middleware

import (
	"github.com/ridersync/platform/session/testsession"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	jwt "github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

func TestOptionalAuthNeverDowngradesSuppliedCredentials(t *testing.T) {
	testsession.Serve(t)
	const secret = "local-session-test-secret-with-at-least-32-characters"
	const identity = "550e8400-e29b-41d4-a716-446655440000"
	t.Setenv("JWT_SECRET", secret)
	gin.SetMode(gin.TestMode)
	sign := func(claims jwt.MapClaims, key string) string {
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(key))
		if err != nil {
			t.Fatal(err)
		}
		return "Bearer " + token
	}
	future := time.Now().Add(time.Hour).Unix()
	cases := []struct {
		name     string
		supplied bool
		header   string
		status   int
		wantUser uuid.UUID
	}{
		{"anonymous without header", false, "", http.StatusOK, uuid.Nil},
		{"valid personalized session", true, sign(jwt.MapClaims{"sub": identity, "exp": future}, secret), http.StatusOK, uuid.MustParse(identity)},
		{"legacy user_id claim", true, sign(jwt.MapClaims{"user_id": identity, "exp": future}, secret), http.StatusOK, uuid.MustParse(identity)},
		{"expired access token", true, sign(jwt.MapClaims{"sub": identity, "exp": time.Now().Add(-time.Minute).Unix()}, secret), http.StatusUnauthorized, uuid.Nil},
		{"missing expiry", true, sign(jwt.MapClaims{"sub": identity}, secret), http.StatusUnauthorized, uuid.Nil},
		{"future not-before", true, sign(jwt.MapClaims{"sub": identity, "exp": future, "nbf": future}, secret), http.StatusUnauthorized, uuid.Nil},
		{"invalid signature", true, sign(jwt.MapClaims{"sub": identity, "exp": future}, "another-secret-with-at-least-32-characters"), http.StatusUnauthorized, uuid.Nil},
		{"malformed token", true, "Bearer invalid", http.StatusUnauthorized, uuid.Nil},
		{"empty bearer", true, "Bearer ", http.StatusUnauthorized, uuid.Nil},
		{"empty supplied header", true, "", http.StatusUnauthorized, uuid.Nil},
		{"unsupported scheme", true, "Basic abc", http.StatusUnauthorized, uuid.Nil},
		{"missing identity", true, sign(jwt.MapClaims{"exp": future}, secret), http.StatusUnauthorized, uuid.Nil},
		{"malformed identity", true, sign(jwt.MapClaims{"sub": "not-a-uuid", "exp": future}, secret), http.StatusUnauthorized, uuid.Nil},
		{"nil identity", true, sign(jwt.MapClaims{"sub": uuid.Nil.String(), "exp": future}, secret), http.StatusUnauthorized, uuid.Nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			called := false
			router := gin.New()
			router.GET("/event", OptionalAuth(), func(c *gin.Context) {
				called = true
				if got := GetAuthenticatedUserID(c); got != tc.wantUser {
					t.Errorf("identity = %s, want %s", got, tc.wantUser)
				}
				c.JSON(http.StatusOK, gin.H{"is_joined": tc.wantUser != uuid.Nil})
			})
			req := httptest.NewRequest(http.MethodGet, "/event", nil)
			if tc.supplied {
				req.Header.Set("Authorization", tc.header)
			}
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, req)
			if recorder.Code != tc.status {
				t.Fatalf("status = %d, want %d; %s", recorder.Code, tc.status, recorder.Body)
			}
			if called != (tc.status == http.StatusOK) {
				t.Fatalf("personalized handler called = %v for HTTP %d", called, tc.status)
			}
		})
	}
}
