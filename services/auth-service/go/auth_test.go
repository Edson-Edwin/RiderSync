package main

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

func TestPasswordAndInputContracts(t *testing.T) {
	for _, badPassword := range []string{"short", "      ", strings.Repeat("é", 37)} {
		if _, err := hashPassword(badPassword); err == nil {
			t.Fatal("invalid password accepted")
		}
	}
	hash, err := hashPassword("abcdef")
	if err != nil || !matches(hash, "abcdef") || matches(hash, "abcdeg") {
		t.Fatal("password verification failed")
	}
	if canonicalPhone("98765 43210") != "+919876543210" || canonicalPhone("00919876543210") != "" || canonicalPhone("+1 (202) 555-0100") != "+12025550100" {
		t.Fatal("phone canonicalization mismatch")
	}
	for _, invalid := range []any{"2020", json.Number("1999.0"), json.Number("1884"), true} {
		if _, err := (object{"year": invalid}).number("year", 1885, 2100); err == nil {
			t.Fatalf("accepted invalid year %v", invalid)
		}
	}
}

func TestMFACompatibility(t *testing.T) {
	t.Setenv("MFA_ENCRYPTION_KEY", "fixture")
	s := &service{}
	// RFC 6238 SHA-1 test secret at second 59, truncated to 6 digits.
	const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	now := time.Unix(59, 0)
	if validCounter(secret, "287082", -1, now) != 1 || validCounter(secret, "287082", 1, now) != -1 {
		t.Fatal("counter mismatch or replay allowed")
	}
	key := sha256.Sum256([]byte("ridersync-mfa-v1:fixture"))
	block, _ := aes.NewCipher(key[:])
	gcm, _ := cipher.NewGCM(block)
	iv := bytes.Repeat([]byte{123}, 12)
	envelope := base64.StdEncoding.EncodeToString(gcm.Seal(iv, iv, []byte(secret), nil))
	if plain, err := s.open(envelope); err != nil || plain != secret {
		t.Fatal("legacy envelope did not decode")
	}
	fresh, err := s.seal(secret)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := base64.StdEncoding.DecodeString(fresh)
	if plain, err := gcm.Open(nil, raw[:12], raw[12:], nil); err != nil || string(plain) != secret {
		t.Fatal("incompatible MFA envelope")
	}
	if _, err := s.open("invalid"); err == nil {
		t.Fatal("accepted corrupt envelope")
	}
}

func TestSignedSession(t *testing.T) {
	id := uuid.NewString()
	for _, size := range []int{32, 48, 64} {
		s := &service{key: bytes.Repeat([]byte{42}, size), ttl: time.Minute}
		token, err := s.sign(object{"id": id, "role": "ROLE_USER", "email": "fixture@example.com"})
		if err != nil {
			t.Fatal(err)
		}
		if sub, _, err := s.parse(token); err != nil || sub != id {
			t.Fatal("session not recognized")
		}
		for _, claims := range []jwt.MapClaims{{"sub": id}, {"sub": id, "exp": time.Now().Unix() - 1}, {"sub": "invalid", "exp": time.Now().Unix() + 120}} {
			raw, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(s.key)
			if _, _, err = s.parse(raw); err == nil {
				t.Fatal("invalid session accepted")
			}
		}
	}
}

func TestAccessGates(t *testing.T) {
	t.Setenv("CORS_ORIGINS", "https://test.example")
	handler := (&service{internal: "fixture-token"}).routes()
	for _, path := range []string{"/api/v1/internal/users/batch", "/api/v1/users/me", "/api/v1/admin/users"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != 401 {
			t.Fatal(path, w.Code)
		}
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodOptions, "/api/v1/users/me", nil)
	r.Header.Set("Origin", "https://test.example")
	handler.ServeHTTP(w, r)
	if w.Code != 204 || !strings.Contains(w.Header().Get("Access-Control-Allow-Methods"), "PATCH") {
		t.Fatal("missing CORS preflight")
	}
}

func TestGatewayOrigin(t *testing.T) {
	for _, key := range []string{"CORS_ORIGINS", "ALLOWED_ORIGINS", "ALLOWED_ORIGIN", "APP_ENV", "SPRING_PROFILES_ACTIVE"} {
		t.Setenv(key, "")
	}
	for _, test := range []struct {
		profile, origins string
		want             int
	}{
		{"", "", 401},
		{"", "https://test.example", 403},
		{"render", "https://test.example", 403},
	} {
		t.Setenv("SPRING_PROFILES_ACTIVE", test.profile)
		t.Setenv("CORS_ORIGINS", test.origins)
		handler := (&service{}).routes()
		r := httptest.NewRequest(http.MethodPost, "/api/v1/users/me/export", nil)
		r.Header.Set("Origin", "http://127.0.0.1:3001")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != test.want || w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Errorf("profile %q: expected %d without a cross-origin grant, got %d", test.profile, test.want, w.Code)
		}
	}
}

func TestJavaKafkaPartitionAndEvent(t *testing.T) {
	// Captured using Kafka Java 3.6.2 Utils.toPositive(Utils.murmur2(keyBytes)) % 2.
	writer := kafkaWriter(nil)
	defer writer.Close()
	for i, want := range []int{0, 1, 1, 1, 0, 1} {
		id := "12345678-1234-4000-8000-00000000000" + string(rune('1'+i))
		e := event{id, "user.created", `{"userId":"test"}`}
		m := e.message()
		if got := writer.Balancer.Balance(m, 0, 1); got != want {
			t.Errorf("key %d assigned partition %d instead of %d", i+1, got, want)
		}
		if string(m.Key) != id || m.Topic != e.Topic || string(m.Value) != e.Payload || len(m.Headers) != 2 ||
			m.Headers[0].Key != "SchemaVersion" || string(m.Headers[0].Value) != "1" || m.Headers[1].Key != "EventID" || string(m.Headers[1].Value) != id {
			t.Fatal("event envelope changed")
		}
	}
}
