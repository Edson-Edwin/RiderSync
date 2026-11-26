package main

import (
	"context"
	"fmt"
	"github.com/jackc/pgx/v5"
	"sync"
	"testing"
	"time"
)

func TestChatReceiptsHistoryClearAndCrossInstanceUpdates(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	pool, err := openChatDB(ctx, chatTestDatabase(t))
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	ride := fmt.Sprintf("receipt-%d", time.Now().UnixNano())
	audience := []chatRecipient{{ID: "two"}, {ID: "three"}}
	send := func(id string) ChatMessage {
		t.Helper()
		m, e := persistMessage(ctx, pool, ChatMessage{ID: id, RideID: ride, SenderID: "one", SenderName: "Alice", Content: id}, id, audience)
		if e != nil {
			t.Fatal(e)
		}
		return m
	}
	page := func(user string) messagePage {
		t.Helper()
		p, e := loadMessagePage(ctx, pool, ride, user, 0, nil)
		if e != nil {
			t.Fatal(e)
		}
		return p
	}
	ack := func(user, state string, ids ...string) int64 {
		t.Helper()
		n, e := recordReceipts(ctx, pool, ride, user, ids, state)
		if e != nil {
			t.Fatal(e)
		}
		return n
	}
	first := send(ride + "-first")
	previousDB := chatDB
	chatDB = pool
	defer func() { chatDB = previousDB }()
	original, found, err := priorMessage(ctx, "one", ride, first.ID)
	if err != nil || !found || original.ID != first.ID || original.RecipientCount != 2 {
		t.Fatalf("committed retry lookup failed: found=%v err=%v", found, err)
	}
	if _, found, err := priorMessage(ctx, "two", ride, first.ID); err != nil || found {
		t.Fatal("retry lookup crossed identity")
	}
	assertStatus := func(delivered, read int) {
		t.Helper()
		statuses, err := loadReceiptStatus(ctx, pool, ride, "one", []string{first.ID})
		if err != nil || len(statuses) != 1 {
			t.Fatalf("sender receipt lookup: %+v %v", statuses, err)
		}
		if status := statuses[0]; status.ID != first.ID || status.Recipients != 2 || status.Delivered != delivered || status.Read != read {
			t.Fatalf("sender receipt counts: %+v; want delivered=%d read=%d", status, delivered, read)
		}
	}
	assertStatus(0, 0)
	if first.RecipientCount != 2 || first.DeliveredCount != 0 || first.ReadCount != 0 || first.Timestamp.IsZero() {
		t.Fatalf("false initial receipt: %+v", first)
	}
	if ack("one", "read", first.ID) != 0 || ack("outsider", "read", first.ID) != 0 {
		t.Fatal("forged receipt accepted")
	}
	if ack("two", "read", first.ID) != 1 || ack("two", "delivered", first.ID) != 0 {
		t.Fatal("receipt not monotonic")
	}
	if m := page("one").Messages[0]; m.DeliveredCount != 1 || m.ReadCount != 1 {
		t.Fatalf("wrong partial counts %+v", m)
	}
	assertStatus(1, 1)
	ack("three", "delivered", first.ID)
	if m := page("one").Messages[0]; m.DeliveredCount != 2 || m.ReadCount != 1 {
		t.Fatalf("wrong delivered counts %+v", m)
	}
	assertStatus(2, 1)
	ack("three", "read", first.ID)
	if m := page("one").Messages[0]; m.ReadCount != 2 {
		t.Fatal("missing read receipt")
	}
	assertStatus(2, 2)
	if page("two").Messages[0].ClientID != "" || page("one").Messages[0].ClientID != first.ID {
		t.Fatal("client retry key exposed to other users")
	}
	second := send(ride + "-second")
	pending, e := loadUndelivered(ctx, pool, "two", []string{ride})
	if e != nil || len(pending) != 1 || pending[0].ID != second.ID {
		t.Fatalf("wrong inbox %v %v", pending, e)
	}
	if pending, e = loadUndelivered(ctx, pool, "two", []string{"different-ride"}); e != nil || len(pending) != 0 {
		t.Fatal("cross-room inbox leak")
	}
	// Clear a frozen UI boundary; messages arriving after confirmation opened survive.
	through, e := clearChat(ctx, pool, ride, "two", first.Sequence)
	if e != nil || through != first.Sequence {
		t.Fatalf("clear: %d %v", through, e)
	}
	if p := page("two"); len(p.Messages) != 1 || p.Messages[0].ID != second.ID || p.ClearedThrough != through {
		t.Fatalf("clear lost new messages %+v", p)
	}
	if len(page("three").Messages) != 2 {
		t.Fatal("clear deleted another user's history")
	}
	if _, e = clearChat(ctx, pool, ride, "two", 0); e != nil || page("two").ClearedThrough != through {
		t.Fatal("clear boundary rewound")
	}
	statuses, e := loadReceiptStatus(ctx, pool, ride, "two", []string{first.ID})
	if e != nil || len(statuses) != 0 {
		t.Fatal("another sender's receipt query leaked")
	}
	// Sequence cursors remain lossless even when database timestamps tie.
	for i := 0; i < 103; i++ {
		send(fmt.Sprintf("%s-%03d", ride, i))
	}
	if _, e = pool.Exec(ctx, "UPDATE chat_schema.messages SET created_at='2026-01-01' WHERE ride_id=$1", ride); e != nil {
		t.Fatal(e)
	}
	seen := map[string]bool{}
	before := int64(0)
	for {
		p, e := loadMessagePage(ctx, pool, ride, "one", before, nil)
		if e != nil {
			t.Fatal(e)
		}
		for _, m := range p.Messages {
			if seen[m.ID] {
				t.Fatal("duplicate page entry")
			}
			seen[m.ID] = true
		}
		if !p.HasMore {
			break
		}
		before = p.Messages[0].Sequence
	}
	if len(seen) != 105 {
		t.Fatalf("history lost messages: %d", len(seen))
	}
	// Concurrent retries commit one durable message and preserve its original audience.
	var wg sync.WaitGroup
	failures := make(chan error, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, e := persistMessage(ctx, pool, ChatMessage{ID: fmt.Sprintf("%s-retry-%d", ride, i), RideID: ride, SenderID: "one", Content: "once"}, "concurrent", audience)
			failures <- e
		}(i)
	}
	wg.Wait()
	close(failures)
	for e := range failures {
		if e != nil {
			t.Fatal(e)
		}
	}
	var count int
	if e = pool.QueryRow(ctx, "SELECT count(*) FROM chat_schema.messages WHERE ride_id=$1 AND idempotency_key='concurrent'", ride).Scan(&count); e != nil || count != 1 {
		t.Fatalf("retry duplicated: %d %v", count, e)
	}
	// A second connection observes committed writes without sharing process memory.
	listener, e := pgx.ConnectConfig(ctx, pool.Config().ConnConfig.Copy())
	if e != nil {
		t.Fatal(e)
	}
	defer listener.Close(ctx)
	if _, e = listener.Exec(ctx, "LISTEN ridersync_chat_updates"); e != nil {
		t.Fatal(e)
	}
	send(ride + "-notify")
	waitCtx, stop := context.WithTimeout(ctx, 3*time.Second)
	defer stop()
	notification, e := listener.WaitForNotification(waitCtx)
	if e != nil || notification.Payload != ride {
		t.Fatalf("missing cross-instance notification: %v %v", notification, e)
	}
	// Exercise the production listener as well, including shutdown releasing its
	// dedicated connection. Await LISTEN registration instead of timing sleeps.
	config := pool.Config().ConnConfig.Copy()
	config.RuntimeParams["application_name"] = ride
	listenCtx, stopListener := context.WithCancel(ctx)
	finished := make(chan struct{})
	go func() { defer close(finished); listenChatUpdates(listenCtx, config) }()
	defer func() {
		stopListener()
		select {
		case <-finished:
		case <-time.After(3 * time.Second):
			t.Error("chat listener did not stop")
		}
	}()
	deadline := time.Now().Add(5 * time.Second)
	for {
		var registered bool
		if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND query='LISTEN ridersync_chat_updates')", ride).Scan(&registered); err != nil {
			t.Fatal(err)
		}
		if registered {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("production listener did not register")
		}
		time.Sleep(20 * time.Millisecond)
	}
	events, unsubscribe, ok := chatEvents.subscribe(ride)
	if !ok {
		t.Fatal("event subscription failed")
	}
	defer unsubscribe()
	send(ride + "-instance-notification")
	select {
	case <-events:
	case <-time.After(3 * time.Second):
		t.Fatal("production listener lost committed event")
	}
}
