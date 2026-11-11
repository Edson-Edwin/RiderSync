package middleware

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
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
