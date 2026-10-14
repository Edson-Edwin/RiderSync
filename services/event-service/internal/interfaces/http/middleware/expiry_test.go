package middleware

import (
	jwt "github.com/golang-jwt/jwt/v5"
	"testing"
	"time"
)

func TestExpiredAndMissingExpiryRejected(t *testing.T) {
	secret := "test-secret-with-at-least-32-characters"
	for _, claims := range []jwt.RegisteredClaims{
		{Subject: "550e8400-e29b-41d4-a716-446655440000"},
		{Subject: "550e8400-e29b-41d4-a716-446655440000", ExpiresAt: jwt.NewNumericDate(time.Now().Add(-time.Minute))},
		{Subject: "550e8400-e29b-41d4-a716-446655440000", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)), NotBefore: jwt.NewNumericDate(time.Now().Add(time.Hour))},
	} {
		token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := verifyHMACJWT(token, secret); err == nil {
			t.Fatal("invalid time claims accepted")
		}
	}
}
