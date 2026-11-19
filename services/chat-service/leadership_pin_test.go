package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestPinChecksCurrentAcceptedLeadership(t *testing.T) {
	const ride = "club-ride"
	previous := store
	store = &ChatStore{messages: map[string][]ChatMessage{ride: {{ID: "briefing", Sequence: 1}}}}
	t.Cleanup(func() { store = previous })
	t.Setenv("JWT_SECRET", testAuthSecret)
	token := "Bearer " + validAuthToken(t, "friend", time.Now().Add(time.Hour))
	var membership atomic.Value
	var reads atomic.Int32
	rides := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/rides/"+ride+"/membership" || r.Header.Get("Authorization") != token {
			t.Error("expected membership lookup for this rider and ride")
		}
		reads.Add(1)
		fmt.Fprint(w, membership.Load().(string))
	}))
	defer rides.Close()
	t.Setenv("RIDE_SERVICE_URL", rides.URL)
	cases := []struct {
		role, status string
		enable       bool
		code         int
		pinned       bool
	}{
		{"CO_LEADER", "INVITED", true, 403, false},
		{"RIDER", "ACCEPTED", true, 403, false},
		{"CO_LEADER", "ACCEPTED", true, 200, true},
		{"RIDER", "ACCEPTED", false, 403, true},
		{"SWEEP", "ACCEPTED", false, 403, true},
		{"leader", "ACCEPTED", false, 200, false},
	}
	for i, tc := range cases {
		membership.Store(fmt.Sprintf(`{"member":true,"role":%q,"status":%q}`, tc.role, tc.status))
		body := fmt.Sprintf(`{"ride_id":%q,"message_id":"briefing","action":"pin","enabled":%t}`, ride, tc.enable)
		req := httptest.NewRequest("POST", "/api/v1/chat/actions", strings.NewReader(body))
		req.Header.Set("Authorization", token)
		res := httptest.NewRecorder()
		handleChatAction(res, req)
		if res.Code != tc.code || store.messages[ride][0].Pinned != tc.pinned || reads.Load() != int32(i+1) {
			t.Fatalf("role %s status %s expected HTTP %d, pinned=%t and one fresh lookup; got HTTP %d, pinned=%t, total lookups=%d", tc.role, tc.status, tc.code, tc.pinned, res.Code, store.messages[ride][0].Pinned, reads.Load())
		}
	}
}
