package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestChatGroupAPIAndMembership(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	previous := store
	store = &ChatStore{messages: map[string][]ChatMessage{}, touched: map[string]time.Time{}, rooms: map[string]ChatRoom{}}
	defer func() { store = previous }()
	var denied, rosterUnavailable atomic.Bool
	rides := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if denied.Load() {
			w.WriteHeader(403)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/participants") {
			if rosterUnavailable.Load() {
				w.WriteHeader(503)
				return
			}
			w.Write([]byte(`[{"user_id":"one","full_name":"Alice","status":"ACCEPTED"},{"userId":"two","fullName":"Bob","status":"ACCEPTED"},{"userId":"two","status":"ACCEPTED"},{"userId":"invited","status":"INVITED"}]`))
			return
		}
		if r.URL.Path == "/api/v1/rides" {
			if r.URL.Query().Get("mineOnly") != "true" || r.URL.Query().Get("limit") != "50" || r.URL.Query().Get("page") != "3" {
				t.Error("unbounded/wrong inbox membership query")
			}
			w.Write([]byte(`[{"id":"ride"}]`))
			return
		}
		w.Write([]byte(`{"member":true,"status":"ACCEPTED"}`))
	}))
	defer rides.Close()
	t.Setenv("RIDE_SERVICE_URL", rides.URL)
	call := func(handler http.HandlerFunc, user, method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		if user != "" {
			r.Header.Set("Authorization", "Bearer "+validAuthToken(t, user, time.Now().Add(time.Hour)))
		}
		r.Header.Set("Idempotency-Key", "key")
		w := httptest.NewRecorder()
		handler(w, r)
		return w
	}
	for _, body := range []string{
		`{"ride_id":"ride","content":"   "}`,
		`{"ride_id":"ride","content":"` + strings.Repeat("a", 2049) + `"}`,
		`{"ride_id":"ride","content":"reply","metadata":{"reply_to":"missing-message"}}`,
	} {
		w := call(handleMessages, "one", "POST", "/chat/messages", body)
		if w.Code != 400 {
			t.Fatalf("invalid content or reply accepted: %d %s", w.Code, w.Body.String())
		}
		if len(store.messages["ride"]) != 0 || len(store.receipts) != 0 {
			t.Fatal("invalid message created stored state")
		}
	}
	w := call(handleMessages, "one", "POST", "/chat/messages", `{"ride_id":"ride","content":"Hello 👋","sender_id":"victim","sender_name":"forged","timestamp":"1900-01-01T00:00:00Z"}`)
	var message ChatMessage
	if err := json.Unmarshal(w.Body.Bytes(), &message); err != nil || w.Code != 201 {
		t.Fatalf("send %d %s", w.Code, w.Body.String())
	}
	if message.SenderID != "one" || message.SenderName != "Alice" || message.RecipientCount != 1 || time.Since(message.Timestamp) > time.Second {
		t.Fatalf("untrusted message %+v", message)
	}
	rosterUnavailable.Store(true)
	if retry := call(handleMessages, "one", "POST", "/chat/messages", `{"ride_id":"ride","content":"Hello 👋"}`); retry.Code != 201 || !strings.Contains(retry.Body.String(), message.ID) {
		t.Fatal("committed retry depended on a later roster lookup")
	}
	if conflict := call(handleMessages, "one", "POST", "/chat/messages", `{"ride_id":"ride","content":"different"}`); conflict.Code != 409 {
		t.Fatal("conflicting retry returned original")
	}
	rosterUnavailable.Store(false)
	receipt := `{"ride_id":"ride","message_ids":["` + message.ID + `"],"state":"read"}`
	if w = call(handleReceipts, "two", "POST", "/chat/receipts", receipt); w.Code != 200 || !strings.Contains(w.Body.String(), `"updated":1`) {
		t.Fatalf("read failed %s", w.Body.String())
	}
	if w = call(handleReceipts, "two", "POST", "/chat/receipts", receipt); !strings.Contains(w.Body.String(), `"updated":0`) {
		t.Fatal("duplicate acknowledgements changed counts")
	}
	if w = call(handleReceipts, "two", "POST", "/chat/receipts", strings.Replace(receipt, `"read"`, `"blue"`, 1)); w.Code != 400 {
		t.Fatal("invalid receipt state accepted")
	}
	if w = call(handleInbox, "two", "GET", "/chat/inbox?page=3", ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"messages":[]`) {
		t.Fatalf("already-read inbox %s", w.Body.String())
	}
	if w = call(handleClearChat, "two", "POST", "/chat/clear", `{"ride_id":"ride","through_sequence":"`+strconv.FormatInt(message.Sequence, 10)+`"}`); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if w = call(handleMessages, "two", "GET", "/chat/messages?ride_id=ride", ""); !strings.Contains(w.Body.String(), `"count":0`) {
		t.Fatal("personal clear failed")
	}
	if w = call(handleMessages, "one", "GET", "/chat/messages?ride_id=ride", ""); !strings.Contains(w.Body.String(), `"count":1`) {
		t.Fatal("clear deleted shared message")
	}
	denied.Store(true)
	for _, endpoint := range []struct {
		h                  http.HandlerFunc
		method, path, body string
	}{{handleMessages, "GET", "/chat/messages?ride_id=ride", ""}, {handleReceipts, "POST", "/chat/receipts", receipt}, {handleClearChat, "POST", "/chat/clear", `{"ride_id":"ride"}`}, {handleChatEvents, "GET", "/chat/events?ride_id=ride", ""}} {
		if w = call(endpoint.h, "two", endpoint.method, endpoint.path, endpoint.body); w.Code != 403 {
			t.Fatalf("revoked membership accepted %s %d", endpoint.path, w.Code)
		}
	}
	if w = call(handleInbox, "", "GET", "/chat/inbox", ""); w.Code != 401 {
		t.Fatal("anonymous inbox allowed")
	}
}

func TestChatHubCoalescesAndReleasesClients(t *testing.T) {
	h := &chatEventHub{rooms: map[string]map[chan struct{}]struct{}{}}
	ch, unsubscribe, ok := h.subscribe("ride")
	if !ok {
		t.Fatal("subscribe failed")
	}
	for i := 0; i < 10000; i++ {
		h.publish("ride")
	}
	if len(ch) != 1 {
		t.Fatal("notifications unbounded")
	}
	unsubscribe()
	unsubscribe()
	if h.clients != 0 || len(h.rooms) != 0 {
		t.Fatal("stream cleanup leaked")
	}
}
