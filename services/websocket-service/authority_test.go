package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/alicebob/miniredis/v2"
	"net/http"
	"strings"
	"testing"
	"time"
)

func authorityFixture(t *testing.T) (*miniredis.Miniredis, *Hub, *Hub) {
	t.Helper()
	t.Setenv("REALTIME_AUTHORITY_ENABLED", "true")
	mr := miniredis.RunT(t)
	a, b := newHub(mr.Addr()), newHub(mr.Addr())
	t.Cleanup(a.Close)
	t.Cleanup(b.Close)
	return mr, a, b
}
func TestAuthorityChangesAndConsent(t *testing.T) {
	ctx := context.Background()
	mr, a, b := authorityFixture(t)
	p := testLocation("one")
	p.Timestamp = p.Timestamp.Add(-time.Second)
	p.session = "sessionA"
	p.start = true
	keys := authorityKeys(p.RideID)
	publish := func(m LocationBroadcast) {
		t.Helper()
		if err := a.Broadcast(ctx, m); err != nil {
			t.Fatal(err)
		}
	}
	publish(p)
	first, err := b.repair(ctx, p.RideID, 0)
	if err != nil || first == 0 {
		t.Fatalf("first: %d %v", first, err)
	}
	publish(p)
	if v, e := b.repair(ctx, p.RideID, first); e != nil || v != first {
		t.Fatalf("retry changed cursor: %d %v", v, e)
	}
	if strings.Contains(mr.HGet(keys[0], p.UserID), p.session) {
		t.Fatal("ingest metadata leaked")
	}
	p.start = false
	for i := 0; i < 4; i++ {
		p.Timestamp = p.Timestamp.Add(time.Millisecond)
		p.Latitude += 1
		publish(p)
	}
	changes, next, err := b.sharedChanges(ctx, p.RideID, first)
	if err != nil || next <= first || len(changes) != 1 {
		t.Fatalf("delta: %d %d %v", next, len(changes), err)
	}
	if ids, e := mr.ZMembers(keys[4]); e != nil || len(ids) != 1 || ids[0] != p.UserID {
		t.Fatal("history not compacted by rider")
	}
	if _, err = b.repair(ctx, p.RideID, first); err != nil {
		t.Fatal(err)
	}
	if got := b.locations.snapshot(p.RideID, false); len(got) != 1 || got[0].Latitude != p.Latitude {
		t.Fatal("lost last update")
	}
	stop := p
	stop.SpeedKmh = -1
	publish(stop)
	stop.Timestamp = stop.Timestamp.Add(time.Microsecond)
	publish(stop)
	mr.FastForward(31 * time.Second)
	if mr.Exists(keys[4]) || mr.Exists(keys[5]) {
		t.Fatal("idle history retained")
	}
	if _, err = b.repair(ctx, p.RideID, next); err != nil {
		t.Fatal(err)
	}
	if len(b.locations.snapshot(p.RideID, false)) != 0 {
		t.Fatal("unrepaired stop")
	}
	var stored LocationBroadcast
	if json.Unmarshal([]byte(mr.HGet(keys[0], p.UserID)), &stored) != nil || stored.SpeedKmh != -1 || stored.Latitude != 0 || stored.Longitude != 0 || stored.Accuracy != nil {
		t.Fatal("stop retained coordinates")
	}
	if mr.HGet(keys[2], p.UserID) != p.Timestamp.Format(time.RFC3339Nano) {
		t.Fatal("roll call missing observation")
	}
	p.Timestamp = p.Timestamp.Add(time.Millisecond)
	for _, m := range []LocationBroadcast{p, testLocation("one")} {
		if !errors.Is(a.Broadcast(ctx, m), errMembershipDenied) {
			t.Fatal("resurrected stopped session")
		}
	}
	p.start = true
	if !errors.Is(a.Broadcast(ctx, p), errMembershipDenied) {
		t.Fatal("replayed start")
	}
	p.session = "sessionB"
	publish(p)
	if _, err = b.repair(ctx, p.RideID, 0); err != nil || len(b.locations.snapshot(p.RideID, false)) != 1 {
		t.Fatal("explicit restart failed")
	}
}
func TestAuthorityResetAndRevocation(t *testing.T) {
	mr, a, b := authorityFixture(t)
	ctx := context.Background()
	p := testLocation("one")
	if err := a.Broadcast(ctx, p); err != nil {
		t.Fatal(err)
	}
	v, err := b.repair(ctx, p.RideID, 0)
	if err != nil {
		t.Fatal(err)
	}
	barrier := b.locations.revision
	newer := testLocation("two")
	if err = b.DispatchLocal(p.RideID, newer); err != nil {
		t.Fatal(err)
	}
	b.dropMissing(p.RideID, barrier, nil)
	if got := b.locations.snapshot(p.RideID, false); len(got) != 1 || got[0].UserID != "two" {
		t.Fatal("revision barrier")
	}
	mr.FlushAll()
	if _, err = b.repair(ctx, p.RideID, v); err != nil || len(b.locations.snapshot(p.RideID, false)) != 0 {
		t.Fatal("stale snapshot after reset")
	}
	ctx2, cancel := context.WithCancel(ctx)
	defer cancel()
	b.rooms[p.RideID] = map[*SSEClient]bool{&SSEClient{user: p.UserID, opened: p.Timestamp.Add(-time.Second), close: cancel, ch: make(chan LocationBroadcast, 1)}: true}
	mr.HSet(authorityKeys(p.RideID)[3], p.UserID, fmt.Sprint(p.Timestamp.UnixMicro()))
	if _, err = b.repair(ctx, p.RideID, 0); err != nil || ctx2.Err() == nil {
		t.Fatal("missed revocation")
	}
	p.Timestamp = p.Timestamp.Add(time.Millisecond)
	if !errors.Is(a.Broadcast(ctx, p), errMembershipDenied) {
		t.Fatal("cached grant used after removal")
	}
	disabled := newHub("")
	defer disabled.Close()
	if disabled.Broadcast(ctx, p) == nil || len(disabled.locations.snapshot(p.RideID, false)) != 0 {
		t.Fatal("local acceptance")
	}
}
func TestAuthorityTuplePrecision(t *testing.T) {
	p := testLocation("one\"two")
	accuracy := 2.125
	p.Accuracy = &accuracy
	p.Longitude = 89.12345678912345
	frame := newLocationState(p, 1).compactFrame(true)
	var row []any
	if json.Unmarshal(frame[6:], &row) != nil || len(row) != 7 || row[0] != p.UserID || row[1] != p.Timestamp.Format(time.RFC3339Nano) || row[3] != p.Longitude || row[6] != accuracy {
		t.Fatal("tuple lost precision")
	}
	p.Offline = true
	if newLocationState(p, 1).compactFrame(true) != nil {
		t.Fatal("shortened offline observation")
	}
}

func TestAuthorityHTTPStopRefusesLateUploadAndStreamFallback(t *testing.T) {
	t.Setenv("REALTIME_AUTHORITY_ENABLED", "true")
	mr := miniredis.RunT(t)
	server, token := newRealtimeTestServer(t)
	hub.Close()
	hub = newHub(mr.Addr())
	telemetry = configuredTelemetry()
	base := time.Now().UTC().Add(-time.Second)
	send := func(session string, start bool, at time.Duration, speed int, want int) {
		t.Helper()
		raw := fmt.Sprintf(`{"ride_id":"realtime-ride","sharing_session":%q,"start_sharing":%t,"timestamp":%q,"speed_kmh":%d,"latitude":9,"longitude":76}`, session, start, base.Add(at).Format(time.RFC3339Nano), speed)
		req, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/ws/broadcast", strings.NewReader(raw))
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("got status %d want %d", res.StatusCode, want)
		}
		if want == 200 {
			var ack map[string]any
			if json.NewDecoder(res.Body).Decode(&ack) != nil || ack["distributed"] != true || ack["gps_persisted"] != true || ack["telemetry_queued"] != false {
				t.Fatal("incorrect ack")
			}
		}
	}
	send("wrong!", true, 0, 20, 400)
	send("a", true, 0, 20, 200)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", server.URL+"/ws/tracking?ride_id=realtime-ride&compact=1&batch=2", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	stream, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	reader := bufio.NewReader(stream.Body)
	line, err := reader.ReadString('\n')
	if err != nil || !strings.HasPrefix(line, `data: ["one",`) {
		t.Fatal("missing negotiated frame")
	}
	reader.ReadString('\n')
	send("a", false, time.Millisecond, -1, 200)
	line, err = reader.ReadString('\n')
	if err != nil || !strings.Contains(line, `"speed_kmh":-1`) || !strings.Contains(line, `"latitude":0`) {
		t.Fatal("missing full stop")
	}
	send("a", false, 2*time.Millisecond, 10, 403)
	send("b", true, time.Millisecond, 10, 409)
	send("b", true, 2*time.Millisecond, 10, 200)
	send("a", false, 3*time.Millisecond, -1, 403)
	mr.Close()
	send("b", false, 3*time.Millisecond, 10, 503)
}

func TestAuthorityLegacyCannotBypassStopAfterPartialLoss(t *testing.T) {
	mr, h, _ := authorityFixture(t)
	ctx := context.Background()
	msg := testLocation("legacy")
	for i := 0; i < 2; i++ {
		msg.Timestamp = msg.Timestamp.Add(time.Millisecond)
		if err := h.Broadcast(ctx, msg); err != nil {
			t.Fatal(err)
		}
	}
	stop := msg
	stop.SpeedKmh = -1
	if err := h.Broadcast(ctx, stop); err != nil {
		t.Fatal(err)
	}
	keys := authorityKeys(msg.RideID)
	for _, key := range []string{keys[6], keys[1]} {
		mr.Del(key)
		msg.Timestamp = msg.Timestamp.Add(time.Millisecond)
		if !errors.Is(h.Broadcast(ctx, msg), errMembershipDenied) {
			t.Fatal("legacy retry crossed a stop without proof of continuity")
		}
	}
}

func TestAuthorityWarmCacheTiesAndIdleCapacity(t *testing.T) {
	_, writer, h := authorityFixture(t)
	ctx := context.Background()
	msg := testLocation("one")
	msg.Timestamp = msg.Timestamp.Truncate(time.Microsecond).Add(900 * time.Nanosecond)
	for i := 0; i < maxLocalLocations; i++ {
		entry := testLocation(fmt.Sprint(i))
		entry.RideID = fmt.Sprint(i / 100)
		if _, err := h.locations.set(entry); err != nil {
			t.Fatal(err)
		}
	}
	h.rooms["0"] = map[*SSEClient]bool{&SSEClient{}: true}
	if err := writer.Broadcast(ctx, msg); err != nil {
		t.Fatal(err)
	}
	if got, err := h.Snapshot(ctx, msg.RideID, false); err != nil || len(got) != 1 || len(h.locations.snapshot("0", false)) != 100 {
		t.Fatal("failed to reclaim dormant rooms or lost active state")
	}
	msg.Timestamp = msg.Timestamp.Add(-800 * time.Nanosecond)
	msg.SpeedKmh = -1
	if err := writer.Broadcast(ctx, msg); err != nil {
		t.Fatal(err)
	}
	if got, err := h.Snapshot(ctx, msg.RideID, false); err != nil || len(got) != 0 {
		t.Fatal("microsecond stop tie lost on warm reader")
	}
}
