package session

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSessionAuthorityCannotSubstituteIdentityOrForwardCredentials(t *testing.T) {
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("redirect received a bearer") }))
	defer target.Close()
	for _, test := range []struct {
		body         string
		status, want int
	}{
		{`{"user_id":"rider"}`, 200, 200}, {`{"user_id":"other"}`, 200, 401}, {`{}`, 200, 503}, {"", 302, 503}, {"", 429, 503}, {"", 403, 401},
	} {
		origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer fixture" {
				t.Error("credential missing")
			}
			w.Header().Set("Location", target.URL)
			w.WriteHeader(test.status)
			w.Write([]byte(test.body))
		}))
		t.Setenv("AUTH_SERVICE_URL", origin.URL)
		got := Status(context.Background(), "Bearer fixture", "rider")
		origin.Close()
		if got != test.want {
			t.Errorf("status %d, want %d for %d", got, test.want, test.status)
		}
	}
	t.Setenv("AUTH_SERVICE_URL", "http://public.example.invalid")
	if got := Status(context.Background(), "Bearer fixture", "rider"); got != 503 {
		t.Fatal("allowed public plaintext authority")
	}
}
