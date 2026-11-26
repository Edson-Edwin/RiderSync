package middleware

import (
	"github.com/gin-gonic/gin"
	jwt "github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/ridersync/platform/session"
	"net/http"
	"os"
	"strings"
)

const UserIDKey = "authenticated_user_id"

// jwtClaims represents the claims we care about from the JWT
type jwtClaims struct {
	UserID string `json:"user_id"`
	jwt.RegisteredClaims
}

func verifyHMACJWT(tokenStr, secret string) (*jwtClaims, error) {
	claims := &jwtClaims{}
	_, err := jwt.ParseWithClaims(tokenStr, claims, func(*jwt.Token) (interface{}, error) {
		return []byte(secret), nil
	}, jwt.WithValidMethods([]string{"HS256", "HS384", "HS512"}), jwt.WithExpirationRequired())
	if err != nil {
		return nil, err
	}
	return claims, nil
}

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
		userIDStr := claims.Subject
		if userIDStr == "" {
			userIDStr = claims.UserID
		}
		if userIDStr == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "user identity not found in token"})
			return
		}

		userID, err := uuid.Parse(userIDStr)
		if err != nil || userID == uuid.Nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid user ID format in token"})
			return
		}

		if status := session.Status(c.Request.Context(), authHeader, userID.String()); status != http.StatusOK {
			c.AbortWithStatusJSON(status, gin.H{"error": http.StatusText(status)})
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

// OptionalAuth allows anonymous reads only when no credentials were supplied.
// Invalid/expired credentials must return 401 so clients refresh their session
// instead of silently replacing personalized data with anonymous responses.
func OptionalAuth() gin.HandlerFunc {
	authenticate := AuthRequired()
	return func(c *gin.Context) {
		if _, supplied := c.Request.Header[http.CanonicalHeaderKey("Authorization")]; !supplied {
			c.Next()
			return
		}
		authenticate(c)
	}
}
