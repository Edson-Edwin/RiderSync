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

func TestUnreadSnapshotBoundaries(t *testing.T) {
	s := &ChatStore{messages: map[string][]ChatMessage{}, rooms: map[string]ChatRoom{}, touched: map[string]time.Time{}}
	save := func(id string, who string, recipients []chatRecipient) ChatMessage {
		m, err := s.saveMessage(ChatMessage{ID: id, RideID: "r", SenderID: who, Content: id}, "", recipients)
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	audience := []chatRecipient{{ID: "u"}}
	first := save("cleared", "v", audience)
	s.clearChat("r", "u", first.Sequence)
	save("old", "v", nil)
	save("self", "u", audience)
	save("already-read", "v", audience)
	save("kept", "v", audience)
	s.recordReceipts("r", "u", []string{"already-read"}, "read")
	s.recordReceipts("r", "u", []string{"kept"}, "delivered")
	rows, err := s.unreadSnapshot("r", "u")
	if err != nil || len(rows) != 1 || rows[0].ID != "kept" || s.receipts["kept"]["u"].read {
		t.Fatalf("wrong snapshot %+v %v", rows, err)
	}
	save("later", "v", audience)
	s.messages["r"][4].Content = "edited"
	if rows[0].Text != "kept" {
		t.Fatal("snapshot changed retroactively")
	}
	again, _ := s.unreadSnapshot("r", "u")
	if len(again) != 2 || again[0].Text != "edited" {
		t.Fatal("new snapshot ignored edit")
	}
	s.messages["r"] = s.messages["r"][:5]
	again, _ = s.unreadSnapshot("r", "u")
	if len(again) != 1 {
		t.Fatal("deleted row retained")
	}
}
func TestUnreadSnapshotRechecksMembership(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	allowed := true
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"member": allowed, "status": "ACCEPTED"})
	}))
	defer server.Close()
	t.Setenv("RIDE_SERVICE_URL", server.URL)
	token := validAuthToken(t, "member", time.Now().Add(time.Hour))
	get := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/api/v1/chat/messages?ride_id=scope-test&scope=unread_snapshot", nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handleMessages(w, r)
		return w
	}
	w := get()
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal(w.Code, w.Body)
	}
	allowed = false
	if w = get(); w.Code != 403 {
		t.Fatal(w.Code, w.Body)
	}
}
func TestUnreadSnapshotPostgres(t *testing.T) {
	ctx := context.Background()
	db, err := openChatDB(ctx, chatTestDatabase(t))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	t.Run("recent summary window and clear boundary", func(t *testing.T) { checkRecentSummaryPostgres(t, db) })
	ride := fmt.Sprintf("unread-%d", time.Now().UnixNano())
	save := func(id string) ChatMessage {
		m, err := persistMessage(ctx, db, ChatMessage{ID: ride + id, RideID: ride, SenderID: "other", Content: id}, "", []chatRecipient{{ID: "reader"}})
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	old := save("old")
	if _, err = clearChat(ctx, db, ride, "reader", old.Sequence); err != nil {
		t.Fatal(err)
	}
	read := save("read")
	kept := save("current")
	if _, err = recordReceipts(ctx, db, ride, "reader", []string{read.ID}, "read"); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		rows, err := loadUnreadSnapshot(ctx, db, ride, "reader")
		if err != nil || len(rows) != 1 || rows[0].ID != kept.ID {
			t.Fatalf("snapshot %+v %v", rows, err)
		}
	}
	rows, err := loadUnreadSnapshot(ctx, db, ride, "outsider")
	if err != nil || len(rows) != 0 {
		t.Fatal("wrong recipient")
	}
}

func TestUnreadSnapshotRefusesPartialCoverage(t *testing.T) {
	s := &ChatStore{messages: map[string][]ChatMessage{}, rooms: map[string]ChatRoom{}, touched: map[string]time.Time{"r": time.Now()}}
	s.initLocked()
	for n := 0; n <= maxSummaryMessages; n++ {
		id := fmt.Sprint(n)
		s.messages["r"] = append(s.messages["r"], ChatMessage{ID: id, RideID: "r", Sequence: int64(n + 1)})
		s.receipts[id] = map[string]*memoryReceipt{"reader": {}}
	}
	rows, err := s.unreadSnapshot("r", "reader")
	if rows != nil || err != errSummarySize {
		t.Fatal("oversized snapshot must not produce partial output")
	}
}
