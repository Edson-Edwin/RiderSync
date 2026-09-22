package middleware

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/base64"
	"encoding/json"
	"hash"
	"net/http"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

const UserIDKey = "authenticated_user_id"

// jwtClaims represents the claims we care about from the JWT
type jwtClaims struct {
	Sub    string `json:"sub"`
	UserID string `json:"user_id"`
}

// verifyHMACJWT validates a JWT token and extracts claims.
// Returns claims, nil on success; nil, error on failure.
func verifyHMACJWT(tokenStr, secret string) (*jwtClaims, error) {
	parts := strings.Split(tokenStr, ".")
	if len(parts) != 3 {
		return nil, &jwtError{"invalid token format"}
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, &jwtError{"invalid header encoding"}
	}
	var header struct {
		Alg string `json:"alg"`
	}
	if err := json.Unmarshal(headerBytes, &header); err != nil {
		return nil, &jwtError{"invalid header JSON"}
	}

	var hf func() hash.Hash
	switch header.Alg {
	case "HS256":
		hf = sha256.New
	case "HS384":
		hf = sha512.New384
	case "HS512":
		hf = sha512.New
	default:
		return nil, &jwtError{"unsupported signature algorithm: " + header.Alg}
	}

	// Verify signature: HMAC of "header.payload"
	h := hmac.New(hf, []byte(secret))
	h.Write([]byte(parts[0] + "." + parts[1]))
	expectedSig := base64.RawURLEncoding.EncodeToString(h.Sum(nil))

	if !hmac.Equal([]byte(expectedSig), []byte(parts[2])) {
		return nil, &jwtError{"invalid signature"}
	}

	// Decode payload
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, &jwtError{"invalid payload encoding"}
	}

	var claims jwtClaims
	if err := json.Unmarshal(payload, &claims); err != nil {
		return nil, &jwtError{"invalid payload JSON"}
	}

	return &claims, nil
}

type jwtError struct{ msg string }

func (e *jwtError) Error() string { return e.msg }

func getJWTSecret() string {
	s := os.Getenv("JWT_SECRET")
	if s == "" {
		panic("JWT_SECRET environment variable must be set")
	}
	if len(s) < 32 {
		panic("JWT_SECRET must be at least 32 characters long")
	}
	return s
}

// AuthRequired is a Gin middleware that validates a JWT Bearer token.
func AuthRequired() gin.HandlerFunc {
	secret := getJWTSecret()
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		if authHeader == "" || !strings.HasPrefix(authHeader, "Bearer ") {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "missing or invalid Authorization header"})
			return
		}

		tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
		claims, err := verifyHMACJWT(tokenStr, secret)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
			return
		}

		// Extract user ID from sub or user_id claim
		userIDStr := claims.Sub
		if userIDStr == "" {
			userIDStr = claims.UserID
		}
		if userIDStr == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "user identity not found in token"})
			return
		}

		userID, err := uuid.Parse(userIDStr)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid user ID format in token"})
			return
		}

		c.Set(UserIDKey, userID)
		c.Next()
	}
}

// GetAuthenticatedUserID retrieves the authenticated user's UUID from context.
// Returns uuid.Nil if not authenticated.
func GetAuthenticatedUserID(c *gin.Context) uuid.UUID {
	if val, exists := c.Get(UserIDKey); exists {
		if id, ok := val.(uuid.UUID); ok {
			return id
		}
	}
	return uuid.Nil
}

// OptionalAuth tries to parse a JWT but does not abort if missing/invalid.
func OptionalAuth() gin.HandlerFunc {
	secret := getJWTSecret()
	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		if authHeader == "" || !strings.HasPrefix(authHeader, "Bearer ") {
			c.Next()
			return
		}
		tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
		claims, err := verifyHMACJWT(tokenStr, secret)
		if err != nil {
			c.Next()
			return
		}
		userIDStr := claims.Sub
		if userIDStr == "" {
			userIDStr = claims.UserID
		}
		if id, err := uuid.Parse(userIDStr); err == nil {
			c.Set(UserIDKey, id)
		}
		c.Next()
	}
}
