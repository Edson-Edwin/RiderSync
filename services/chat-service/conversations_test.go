package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestConversationsMembershipPreviewAndUnread(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	previous := store
	store = &ChatStore{messages: map[string][]ChatMessage{}, touched: map[string]time.Time{}, rooms: map[string]ChatRoom{}}
	defer func() { store = previous }()
	first, _ := store.saveMessage(ChatMessage{ID: "one", RideID: "member-ride", SenderID: "sender", Content: "First"}, "private-retry-key", []chatRecipient{{ID: "member"}})
	last, _ := store.saveMessage(ChatMessage{ID: "two", RideID: "member-ride", SenderID: "sender", Content: "Latest"}, "retry-two", []chatRecipient{{ID: "member"}})
	store.saveMessage(ChatMessage{ID: "secret", RideID: "not-a-member", SenderID: "sender", Content: "Private secret"}, "", []chatRecipient{{ID: "member"}})
	rides := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("mineOnly") != "true" || r.URL.Query().Get("limit") != "50" || r.URL.Query().Get("page") != "2" || r.Header.Get("Authorization") == "" {
			t.Error("unbounded or unauthenticated membership query")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`[{"id":"member-ride","title":"My ride"},{"id":"empty-ride","title":"New ride"}]`))
	}))
	defer rides.Close()
	t.Setenv("RIDE_SERVICE_URL", rides.URL)
	call := func(method, path, user string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		if user != "" {
			req.Header.Set("Authorization", "Bearer "+validAuthToken(t, user, time.Now().Add(time.Hour)))
		}
		res := httptest.NewRecorder()
		handleConversations(res, req)
		return res
	}
	read := func() []Conversation {
		t.Helper()
		res := call("GET", "/chat/conversations?page=2&ride_id=not-a-member", "member")
		var body struct {
			Version       int            `json:"version"`
			Conversations []Conversation `json:"conversations"`
		}
		if res.Code != 200 || res.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(res.Body.Bytes(), &body) != nil || body.Version != 1 || len(body.Conversations) != 2 {
			t.Fatalf("invalid response: %d %s", res.Code, res.Body.String())
		}
		if body.Conversations[0].RideID != "member-ride" || body.Conversations[1].RideID != "empty-ride" {
			t.Fatal("membership leaked")
		}
		return body.Conversations
	}
	data := read()
	if data[0].UnreadCount != 2 || data[0].LastMessage.ID != last.ID || data[0].LastMessage.ClientID != "" || data[1].LastMessage != nil {
		t.Fatalf("wrong preview: %+v", data)
	}
	// Listing previews must not turn sender ticks blue or delivered.
	if receipt := store.receipts[first.ID]["member"]; receipt.read || receipt.delivered {
		t.Fatal("preview changed receipts")
	}
	store.recordReceipts("member-ride", "member", []string{first.ID}, "read")
	if read()[0].UnreadCount != 1 {
		t.Fatal("read count not respected")
	}
	store.clearChat("member-ride", "member", last.Sequence)
	if data = read(); data[0].UnreadCount != 0 || data[0].LastMessage != nil {
		t.Fatal("cleared history leaked into preview")
	}
	if call("GET", "/chat/conversations", "").Code != 401 || call("POST", "/chat/conversations", "member").Code != 405 || call("GET", "/chat/conversations?page=-1", "member").Code != 400 {
		t.Fatal("invalid request accepted")
	}
}

func TestConversationSummariesPostgres(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pool, err := openChatDB(ctx, chatTestDatabase(t))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	ride := fmt.Sprintf("conversation-%d", time.Now().UnixNano())
	first, err := persistMessage(ctx, pool, ChatMessage{ID: ride + "-first", RideID: ride, SenderID: "one", SenderName: "Alice", Content: "Hello"}, "retry", []chatRecipient{{ID: "two"}})
	if err != nil {
		t.Fatal(err)
	}
	load := func() []Conversation {
		t.Helper()
		data := []Conversation{{ChatRoom: ChatRoom{RideID: ride}}, {ChatRoom: ChatRoom{RideID: ride + "-empty"}}}
		if err := loadConversations(ctx, pool, "two", data); err != nil {
			t.Fatal(err)
		}
		return data
	}
	data := load()
	if data[0].UnreadCount != 1 || data[0].LastMessage.ID != first.ID || data[0].LastMessage.ClientID != "" || data[1].LastMessage != nil {
		t.Fatal("wrong database preview")
	}
	if _, err = recordReceipts(ctx, pool, ride, "two", []string{first.ID}, "delivered"); err != nil {
		t.Fatal(err)
	}
	if load()[0].UnreadCount != 1 {
		t.Fatal("delivered message incorrectly marked read")
	}
	if _, err = recordReceipts(ctx, pool, ride, "two", []string{first.ID}, "read"); err != nil {
		t.Fatal(err)
	}
	if load()[0].UnreadCount != 0 {
		t.Fatal("read message still unread")
	}
	if _, err = clearChat(ctx, pool, ride, "two", first.Sequence); err != nil {
		t.Fatal(err)
	}
	if load()[0].LastMessage != nil {
		t.Fatal("cleared preview visible")
	}
	second, err := persistMessage(ctx, pool, ChatMessage{ID: ride + "-second", RideID: ride, SenderID: "one", Content: "New after clearing"}, "retry-new", []chatRecipient{{ID: "two"}})
	if err != nil {
		t.Fatal(err)
	}
	if data = load(); data[0].LastMessage.ID != second.ID || data[0].UnreadCount != 1 {
		t.Fatal("new message lost after clearing")
	}
}
