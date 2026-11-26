package middleware

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"github.com/ridersync/platform/session/testsession"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
)

func generateTestJWT(t *testing.T, secret string, sub string, alg string) string {
	header := map[string]string{"alg": alg, "typ": "JWT"}
	headerBytes, _ := json.Marshal(header)
	encodedHeader := base64.RawURLEncoding.EncodeToString(headerBytes)

	payload := map[string]interface{}{"sub": sub, "exp": time.Now().Add(time.Hour).Unix()}
	payloadBytes, _ := json.Marshal(payload)
	encodedPayload := base64.RawURLEncoding.EncodeToString(payloadBytes)

	signingString := encodedHeader + "." + encodedPayload

	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(signingString))
	signature := base64.RawURLEncoding.EncodeToString(h.Sum(nil))

	return signingString + "." + signature
}

func setupTestRouter(middleware gin.HandlerFunc) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(middleware)
	r.GET("/test", func(c *gin.Context) {
		userID := GetAuthenticatedUserID(c)
		if userID != uuid.Nil {
			c.String(http.StatusOK, userID.String())
		} else {
			c.String(http.StatusOK, "unauthenticated")
		}
	})
	return r
}

func TestAuthRequired(t *testing.T) {
	testsession.Serve(t)
	secret := "12345678901234567890123456789012"
	os.Setenv("JWT_SECRET", secret)
	defer os.Unsetenv("JWT_SECRET")

	router := setupTestRouter(AuthRequired())

	testCases := []struct {
		name           string
		setupRequest   func(*http.Request)
		expectedStatus int
		expectedBody   string
	}{
		{
			name: "Valid Token",
			setupRequest: func(req *http.Request) {
				token := generateTestJWT(t, secret, "550e8400-e29b-41d4-a716-446655440000", "HS256")
				req.Header.Set("Authorization", "Bearer "+token)
			},
			expectedStatus: http.StatusOK,
			expectedBody:   "550e8400-e29b-41d4-a716-446655440000",
		},
		{
			name:           "Missing Header",
			setupRequest:   func(req *http.Request) {},
			expectedStatus: http.StatusUnauthorized,
		},
		{
			name: "Invalid Token Signature",
			setupRequest: func(req *http.Request) {
				token := generateTestJWT(t, "wrong-secret-1234567890123456789", "550e8400-e29b-41d4-a716-446655440000", "HS256")
				req.Header.Set("Authorization", "Bearer "+token)
			},
			expectedStatus: http.StatusUnauthorized,
		},
		{
			name: "Invalid UUID",
			setupRequest: func(req *http.Request) {
				token := generateTestJWT(t, secret, "invalid-uuid", "HS256")
				req.Header.Set("Authorization", "Bearer "+token)
			},
			expectedStatus: http.StatusUnauthorized,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			req, _ := http.NewRequest(http.MethodGet, "/test", nil)
			tc.setupRequest(req)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)

			assert.Equal(t, tc.expectedStatus, w.Code)
			if tc.expectedBody != "" {
				assert.Equal(t, tc.expectedBody, w.Body.String())
			}
		})
	}
}

func TestOptionalAuth(t *testing.T) {
	testsession.Serve(t)
	secret := "12345678901234567890123456789012"
	os.Setenv("JWT_SECRET", secret)
	defer os.Unsetenv("JWT_SECRET")

	router := setupTestRouter(OptionalAuth())

	testCases := []struct {
		name           string
		setupRequest   func(*http.Request)
		expectedStatus int
		expectedBody   string
	}{
		{
			name: "Valid Token",
			setupRequest: func(req *http.Request) {
				token := generateTestJWT(t, secret, "550e8400-e29b-41d4-a716-446655440000", "HS256")
				req.Header.Set("Authorization", "Bearer "+token)
			},
			expectedStatus: http.StatusOK,
			expectedBody:   "550e8400-e29b-41d4-a716-446655440000",
		},
		{
			name:           "Missing Header",
			setupRequest:   func(req *http.Request) {},
			expectedStatus: http.StatusOK,
			expectedBody:   "unauthenticated",
		},
		{
			name: "Invalid Token Signature must refresh instead of becoming anonymous",
			setupRequest: func(req *http.Request) {
				token := generateTestJWT(t, "wrong-secret-1234567890123456789", "550e8400-e29b-41d4-a716-446655440000", "HS256")
				req.Header.Set("Authorization", "Bearer "+token)
			},
			expectedStatus: http.StatusUnauthorized,
			expectedBody:   "",
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			req, _ := http.NewRequest(http.MethodGet, "/test", nil)
			tc.setupRequest(req)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)

			assert.Equal(t, tc.expectedStatus, w.Code)
			if tc.expectedBody != "" {
				assert.Equal(t, tc.expectedBody, w.Body.String())
			}
		})
	}
}

func TestGetJWTSecretPanic(t *testing.T) {
	os.Unsetenv("JWT_SECRET")
	assert.Panics(t, func() {
		getJWTSecret()
	})

	os.Setenv("JWT_SECRET", "short")
	defer os.Unsetenv("JWT_SECRET")
	assert.Panics(t, func() {
		getJWTSecret()
	})
}

func TestRevokedOrUnavailableSessionCannotReachEventWrite(t *testing.T) {
	const secret = "fixture-signing-secret-with-at-least-32-characters"
	t.Setenv("JWT_SECRET", secret)
	setStatus := testsession.Serve(t)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	writes := 0
	router.POST("/events", AuthRequired(), func(c *gin.Context) { writes++; c.Status(201) })
	auth := "Bearer " + generateTestJWT(t, secret, uuid.NewString(), "HS256")
	for _, step := range []struct{ authority, status, writes int }{{200, 201, 1}, {401, 401, 1}, {403, 401, 1}, {500, 503, 1}, {200, 201, 2}} {
		setStatus(step.authority)
		req := httptest.NewRequest("POST", "/events", nil)
		req.Header.Set("Authorization", auth)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		if response.Code != step.status || writes != step.writes {
			t.Fatalf("authority=%d status=%d writes=%d", step.authority, response.Code, writes)
		}
	}
}
