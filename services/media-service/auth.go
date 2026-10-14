package main

import (
	jwt "github.com/golang-jwt/jwt/v5"
	"strings"
)

// Validate the signature and time claims together. Spring issues all three HMAC
// variants depending on secret length, so explicitly permit those algorithms.
func bearerUserID(header, secret string) string {
	if len(secret) < 32 {
		return ""
	}
	parts := strings.Fields(header)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
		return ""
	}
	claims := &jwt.RegisteredClaims{}
	token, err := jwt.ParseWithClaims(parts[1], claims, func(*jwt.Token) (interface{}, error) {
		return []byte(secret), nil
	}, jwt.WithValidMethods([]string{"HS256", "HS384", "HS512"}), jwt.WithExpirationRequired())
	if err != nil || !token.Valid {
		return ""
	}
	return strings.TrimSpace(claims.Subject)
}
