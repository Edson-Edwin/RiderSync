package main

import (
	jwt "github.com/golang-jwt/jwt/v5"
	"testing"
	"time"
)

const testAuthSecret = "regression-secret-at-least-32-characters"

func validAuthToken(t *testing.T, user string, expires time.Time) string {
	t.Helper()
	claims := jwt.RegisteredClaims{Subject: user, ExpiresAt: jwt.NewNumericDate(expires)}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(testAuthSecret))
	if err != nil {
		t.Fatal(err)
	}
	return token
}
func TestBearerUserIDRejectsInvalidTimeClaims(t *testing.T) {
	for _, test := range []struct {
		name, token string
		want        string
	}{
		{"valid", validAuthToken(t, "rider", time.Now().Add(time.Hour)), "rider"},
		{"expired", validAuthToken(t, "rider", time.Now().Add(-time.Minute)), ""},
		{"short malformed", "a.b.c", ""},
		{"tampered", validAuthToken(t, "rider", time.Now().Add(time.Hour)) + "x", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := bearerUserID("Bearer "+test.token, testAuthSecret); got != test.want {
				t.Fatalf("got %q want %q", got, test.want)
			}
		})
	}
	for _, claims := range []jwt.RegisteredClaims{{Subject: "rider"}, {Subject: "rider", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)), NotBefore: jwt.NewNumericDate(time.Now().Add(time.Hour))}} {
		token, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(testAuthSecret))
		if got := bearerUserID("Bearer "+token, testAuthSecret); got != "" {
			t.Fatalf("invalid claims authenticated %q", got)
		}
	}
	for _, method := range []*jwt.SigningMethodHMAC{jwt.SigningMethodHS256, jwt.SigningMethodHS384, jwt.SigningMethodHS512} {
		token, _ := jwt.NewWithClaims(method, jwt.RegisteredClaims{Subject: "rider", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour))}).SignedString([]byte(testAuthSecret))
		if got := bearerUserID("Bearer "+token, testAuthSecret); got != "rider" {
			t.Fatalf("Spring-compatible %s signature rejected", method.Alg())
		}
	}
}
