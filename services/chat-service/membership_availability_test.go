package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestChatMembershipOutageIsRetryable(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	member := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
	defer member.Close()
	t.Setenv("RIDE_SERVICE_URL", member.URL)
	req := httptest.NewRequest("GET", "/api/v1/chat/messages?ride_id=ride", nil)
	req.Header.Set("Authorization", "Bearer "+validAuthToken(t, "rider", time.Now().Add(time.Hour)))
	w := httptest.NewRecorder()
	handleMessages(w, req)
	if w.Code != 503 {
		t.Fatalf("want retryable 503, got %d", w.Code)
	}
}
