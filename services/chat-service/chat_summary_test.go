package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"

	"github.com/jackc/pgx/v5/pgxpool"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestChatSummaryRechecksAccessAndPreservesReceipts(t *testing.T) {
	t.Setenv("JWT_SECRET", testAuthSecret)
	previous := store
	store = &ChatStore{messages: map[string][]ChatMessage{}, touched: map[string]time.Time{}, rooms: map[string]ChatRoom{}}
	t.Cleanup(func() { store = previous })
	const ride = "summary-membership-test"
	var checks atomic.Int32
	var denyOn atomic.Int32
	membership := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		call := checks.Add(1)
		json.NewEncoder(w).Encode(map[string]any{"member": call != denyOn.Load(), "status": "ACCEPTED"})
	}))
	defer membership.Close()
	t.Setenv("RIDE_SERVICE_URL", membership.URL)
	token := validAuthToken(t, "summary-rider", time.Now().Add(time.Hour))
	get := func(query string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, "/api/v1/chat/messages?ride_id="+ride+"&"+query, nil)
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handleMessages(w, r)
		return w
	}
	for _, item := range []struct{ id, text string }{
		{"old", "Meet at Pump A at 6."},
		{"correction", "Correction: Toolbox Café at 7."},
		{"task", "Anu, please bring the first-aid kit by 2026-12-01."},
		{"noise", "lol just kidding"},
	} {
		_, err := store.saveMessage(ChatMessage{ID: ride + item.id, RideID: ride, SenderID: "s", SenderName: "Dev", Content: item.text}, "", []chatRecipient{{ID: "summary-rider"}})
		if err != nil {
			t.Fatal(err)
		}
	}
	// Both options are used by clients compatible with the legacy snapshot endpoint.
	w := get("summary=unread&scope=unread_snapshot")
	var result summaryResult
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(w.Body.Bytes(), &result) != nil {
		t.Fatalf("summary response %d: %s", w.Code, w.Body)
	}
	if result.Verification != "PASS" || result.Scope != "unread" || result.MessageCount != 4 || len(result.Highlights) != 2 || len(result.Sources) != 3 || len(result.Tasks) != 1 || len(result.SnapshotID) != 64 {
		t.Fatalf("unexpected summary %s", w.Body)
	}
	for _, expected := range []string{"Toolbox Café", `"owner":"Anu"`, "2026-12-01"} {
		if !strings.Contains(w.Body.String(), expected) {
			t.Fatalf("missing %q", expected)
		}
	}
	if strings.Contains(w.Body.String(), "just kidding") {
		t.Fatal("uncited raw message leaked")
	}
	receipt := store.receipts[ride+"task"]["summary-rider"]
	if receipt.read || receipt.delivered {
		t.Fatal("summary changed receipts")
	}
	same := get("summary=unread&known_snapshot=" + url.QueryEscape(result.SnapshotID))
	if same.Code != 200 || !strings.Contains(same.Body.String(), `"unchanged":true`) || strings.Contains(same.Body.String(), "Toolbox") {
		t.Fatalf("conditional response %d %s", same.Code, same.Body)
	}
	denyOn.Store(checks.Load() + 1)
	if denied := get("summary=unread&known_snapshot=" + result.SnapshotID); denied.Code != 403 || strings.Contains(denied.Body.String(), "unchanged") {
		t.Fatal("conditional request bypassed authorization")
	}
	denyOn.Store(checks.Load() + 2)
	if denied := get("summary=recent"); denied.Code != 403 || strings.Contains(denied.Body.String(), "Toolbox") {
		t.Fatal("revoked participant received completed inference")
	}
	wrongScope := get("summary=recent&known_snapshot=" + result.SnapshotID)
	if wrongScope.Code != 200 || strings.Contains(wrongScope.Body.String(), `"unchanged"`) {
		t.Fatal("cross-scope conditional token")
	}
	store.clearChat(ride, "summary-rider", store.sequence)
	w = get("summary=unread&known_snapshot=" + result.SnapshotID)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"message_count":0`) || strings.Contains(w.Body.String(), "Toolbox") {
		t.Fatalf("clear preserved summary: %s", w.Body)
	}
	if bad := get("summary=invalid"); bad.Code != 400 {
		t.Fatal("invalid mode fell through to history")
	}
}

func TestSummaryCheckpointMatchesRelease(t *testing.T) {
	data, err := os.ReadFile("summary/model.json")
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprintf("%x", sha256.Sum256(data)) != "aa87ca4621a1c9bcf65ade8137876c7bc5951f51cff7e9b925f132c11c607016" {
		t.Fatal("summary checkpoint differs from the selected release")
	}
}

func checkRecentSummaryPostgres(t *testing.T, db *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	previous := chatDB
	chatDB = db
	defer func() { chatDB = previous }()
	ride := fmt.Sprintf("recent-summary-%d", time.Now().UnixNano())
	defer db.Exec(ctx, "DELETE FROM chat_schema.messages WHERE ride_id=$1", ride)
	for n := 0; n < 102; n++ {
		id := fmt.Sprintf("%s-%03d", ride, n)
		_, err := db.Exec(ctx, `INSERT INTO chat_schema.messages(id,ride_id,sender_id,sender_name,content,created_at)
			VALUES ($1,$2,'leader','Dev','Meet at Gate A.',now())`, id, ride)
		if err != nil {
			t.Fatal(err)
		}
	}
	rows, err := summarySnapshot(ctx, "recent", ride, "rider")
	if err != nil || len(rows) != 100 || rows[0].ID != ride+"-002" || rows[99].ID != ride+"-101" {
		t.Fatalf("recent range: %d messages, error %v", len(rows), err)
	}
	if _, err = clearChat(ctx, db, ride, "rider", rows[98].Sequence); err != nil {
		t.Fatal(err)
	}
	rows, err = summarySnapshot(ctx, "recent", ride, "rider")
	if err != nil || len(rows) != 1 || rows[0].ID != ride+"-101" {
		t.Fatalf("recent clear boundary: %d messages, error %v", len(rows), err)
	}
}
