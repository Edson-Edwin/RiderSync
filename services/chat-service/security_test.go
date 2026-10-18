package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestChatRejectsSpoofingAndNonMembers(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	member := true
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/participants") {
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte(`[]`))
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{"member": member, "status": "ACCEPTED"})
	}))
	defer server.Close()
	t.Setenv("RIDE_SERVICE_URL", server.URL)
	send := func(token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/chat/messages", bytes.NewBufferString(`{"ride_id":"security-test-ride","sender_id":"victim","content":"hello"}`))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		handleMessages(w, req)
		return w
	}
	if w := send(""); w.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous status %d", w.Code)
	}
	token := validAuthToken(t, "actual-sender", time.Now().Add(time.Hour))
	w := send(token)
	var msg ChatMessage
	json.Unmarshal(w.Body.Bytes(), &msg)
	if w.Code != http.StatusCreated || msg.SenderID != "actual-sender" {
		t.Fatalf("identity spoofing: status %d body %s", w.Code, w.Body.String())
	}
	member = false
	if w := send(token); w.Code != http.StatusForbidden {
		t.Fatalf("nonmember status %d", w.Code)
	}
}
