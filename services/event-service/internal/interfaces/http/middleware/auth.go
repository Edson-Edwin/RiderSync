package middleware

import (
	"github.com/gin-gonic/gin"
	jwt "github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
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
		userIDStr := claims.Subject
		if userIDStr == "" {
			userIDStr = claims.UserID
		}
		if id, err := uuid.Parse(userIDStr); err == nil {
			c.Set(UserIDKey, id)
		}
		c.Next()
	}
}
