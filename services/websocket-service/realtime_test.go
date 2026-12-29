package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	jwt "github.com/golang-jwt/jwt/v5"
	"github.com/gorilla/websocket"
	"github.com/ridersync/websocket-service/proto"
	"github.com/segmentio/kafka-go"
	pb "google.golang.org/protobuf/proto"
)

type testTelemetryWriter struct {
	send func(context.Context, ...kafka.Message) error
}

func (w testTelemetryWriter) WriteMessages(ctx context.Context, m ...kafka.Message) error {
	return w.send(ctx, m...)
}
func (testTelemetryWriter) Close() error { return nil }
func testLocation(user string) LocationBroadcast {
	return LocationBroadcast{RideID: "realtime-ride", UserID: user, Latitude: 9, Longitude: 76, Timestamp: time.Now().UTC()}
}

func TestTelemetryFailureRetriesNewestStateWithinCapacity(t *testing.T) {
	var calls atomic.Int32
	var last LocationBroadcast
	writer := testTelemetryWriter{send: func(ctx context.Context, m ...kafka.Message) error {
		if calls.Add(1) == 1 {
			return errors.New("broker offline")
		}
		return json.Unmarshal(m[0].Value, &last)
	}}
	p := newTelemetryPublisher(writer, 2)
	msg := testLocation("one")
	if err := p.Enqueue(msg); err != nil {
		t.Fatal(err)
	}
	if p.publishBatch(context.Background()) == nil || p.Status().Pending != 1 {
		t.Fatal("failed delivery must remain pending")
	}
	for i := 0; i < 10000; i++ {
		msg.Latitude = float64(i % 90)
		msg.Timestamp = msg.Timestamp.Add(time.Microsecond)
		if err := p.Enqueue(msg); err != nil {
			t.Fatal(err)
		}
	}
	if p.Status().Pending != 1 {
		t.Fatal("outage retained a history instead of the latest state")
	}
	if err := p.publishBatch(context.Background()); err != nil {
		t.Fatal(err)
	}
	if p.Status().Pending != 0 || last.Latitude != msg.Latitude || p.Status().Failures != 1 {
		t.Fatal("latest state was not acknowledged and cleared")
	}
	if err := p.Enqueue(testLocation("two")); err != nil {
		t.Fatal(err)
	}
	if err := p.Enqueue(testLocation("three")); err != nil {
		t.Fatal(err)
	}
	if p.Enqueue(testLocation("four")) == nil || p.Status().Rejected != 1 {
		t.Fatal("queue saturation must be explicit")
	}
}

func TestTelemetryAckCannotRemoveNewerUpdate(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	p := newTelemetryPublisher(testTelemetryWriter{send: func(ctx context.Context, m ...kafka.Message) error { close(started); <-release; return nil }}, 2)
	msg := testLocation("one")
	_ = p.Enqueue(msg)
	done := make(chan error, 1)
	go func() { done <- p.publishBatch(context.Background()) }()
	<-started
	msg.Timestamp = msg.Timestamp.Add(time.Second)
	msg.Latitude = 10
	_ = p.Enqueue(msg)
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if p.Status().Pending != 1 {
		t.Fatal("older acknowledgement deleted a newer location")
	}
}

func TestLatestStateSurvivesSlowViewerAndIncludesEveryRider(t *testing.T) {
	h := newHub("")
	client := &SSEClient{ride: "realtime-ride", ch: make(chan LocationBroadcast, 1)}
	h.Register(client)
	defer h.Unregister(client)
	first := testLocation("one")
	second := testLocation("two")
	_ = h.DispatchLocal(first.RideID, first)
	_ = h.DispatchLocal(second.RideID, second)
	for i := 0; i < 100; i++ {
		first.Timestamp = first.Timestamp.Add(time.Microsecond)
		first.Latitude = float64(i % 90)
		_ = h.DispatchLocal(first.RideID, first)
	}
	<-client.ch
	snapshot := h.locations.snapshot(first.RideID, false)
	if len(snapshot) != 2 || snapshot[0].Latitude != first.Latitude || snapshot[1].UserID != "two" {
		t.Fatalf("latest state lost a rider: %+v", snapshot)
	}
}

func TestRedisSnapshotAvailableOnOtherInstanceAndStopCannotResurrect(t *testing.T) {
	mr := miniredis.RunT(t)
	h1 := newHub(mr.Addr())
	h2 := newHub(mr.Addr())
	defer h1.Close()
	defer h2.Close()
	msg := testLocation("one")
	if err := h1.Broadcast(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	snapshot, err := h2.Snapshot(context.Background(), msg.RideID, false)
	if err != nil || len(snapshot) != 1 || snapshot[0].UserID != msg.UserID {
		t.Fatalf("new instance lost sharing rider: %v %+v", err, snapshot)
	}
	stop := msg
	stop.Timestamp = msg.Timestamp.Add(time.Millisecond)
	stop.SpeedKmh = -1
	if err := h1.Broadcast(context.Background(), stop); err != nil {
		t.Fatal(err)
	}
	if err := h1.Broadcast(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	snapshot, err = h2.Snapshot(context.Background(), msg.RideID, false)
	if err != nil || len(snapshot) != 0 {
		t.Fatalf("stopped rider resurrected: %v %+v", err, snapshot)
	}
	mr.FastForward(lastLocationRetention + time.Second)
	if mr.Exists(liveKeys(msg.RideID)[0]) {
		t.Fatal("inactive ride snapshot retained indefinitely")
	}
}

func TestTelemetryValidationRejectsNonFiniteFutureAndMalformedValues(t *testing.T) {
	for _, value := range []float64{math.NaN(), math.Inf(1), math.Inf(-1)} {
		for _, field := range []string{"latitude", "longitude", "speed", "heading"} {
			msg := testLocation("one")
			switch field {
			case "latitude":
				msg.Latitude = value
			case "longitude":
				msg.Longitude = value
			case "speed":
				msg.SpeedKmh = value
			case "heading":
				msg.Heading = value
			}
			if validateLocationBroadcast(&msg, msg.UserID) == nil {
				t.Fatalf("accepted %s=%v", field, value)
			}
		}
	}
	msg := testLocation("one")
	msg.Timestamp = time.Now().Add(time.Hour)
	if validateLocationBroadcast(&msg, msg.UserID) == nil {
		t.Fatal("future timestamp accepted")
	}
	msg = testLocation("one")
	msg.SpeedKmh = -2
	if validateLocationBroadcast(&msg, msg.UserID) == nil {
		t.Fatal("invalid negative speed accepted")
	}
	msg = testLocation("one")
	msg.Heading = -450
	msg.SpeedKmh = -1
	if err := validateLocationBroadcast(&msg, msg.UserID); err != nil || msg.Heading != 270 {
		t.Fatalf("valid stop/heading rejected: %v", err)
	}
}

func newRealtimeTestServer(t *testing.T) (*httptest.Server, string) {
	t.Helper()
	membership := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/tracking-members") {
			json.NewEncoder(w).Encode([]string{"one"})
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{"member": true, "status": "ACCEPTED"})
	}))
	t.Cleanup(membership.Close)
	t.Setenv("RIDE_SERVICE_URL", membership.URL)
	oldHub, oldTelemetry := hub, telemetry
	hub = newHub("")
	telemetry = newTelemetryPublisher(testTelemetryWriter{send: func(context.Context, ...kafka.Message) error { return errors.New("offline") }}, 1024)
	t.Cleanup(func() { hub.Close(); hub = oldHub; telemetry = oldTelemetry })
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/ws/broadcast", handleBroadcastIngest)
	mux.HandleFunc("/api/v1/ws/ingest", handleWebSocketIngest)
	mux.HandleFunc("/api/v1/ws/locations", handleLiveLocations)
	mux.HandleFunc("/api/v1/ws/clock", handleClock)
	mux.HandleFunc("/ws/tracking", handleSSETrackingStream)
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return server, makeTestToken(t, "one")
}

func TestRetainedLocationsExcludeRemovedRiders(t *testing.T) {
	server, token := newRealtimeTestServer(t)
	for _, user := range []string{"one", "deleted-rider"} {
		msg := testLocation(user)
		msg.RideID = "realtime-ride"
		msg.Timestamp = time.Now().Add(-3 * time.Minute)
		_, _ = hub.locations.set(msg)
	}
	req, _ := http.NewRequest(http.MethodGet, server.URL+"/api/v1/ws/locations?ride_id=realtime-ride&include_offline=true", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	response, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var locations []LocationBroadcast
	if response.StatusCode != 200 {
		t.Fatalf("snapshot status=%d", response.StatusCode)
	}
	if err = json.NewDecoder(response.Body).Decode(&locations); err != nil {
		t.Fatal(err)
	}
	if len(locations) != 1 || locations[0].UserID != "one" || !locations[0].Offline || locations[0].AgeSeconds < 179 {
		t.Fatalf("retained snapshot leaked removed rider or lost age: %+v", locations)
	}
}

func TestOfflineSnapshotSurvivesInstanceChangeButExplicitStopClearsCoordinates(t *testing.T) {
	mr := miniredis.RunT(t)
	h1, h2 := newHub(mr.Addr()), newHub(mr.Addr())
	defer h1.Close()
	defer h2.Close()
	msg := testLocation("one")
	msg.Timestamp = time.Now().Add(-3 * time.Minute)
	if err := h1.Broadcast(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	locations, err := h2.Snapshot(context.Background(), msg.RideID, false, true)
	if err != nil || len(locations) != 1 || !locations[0].Offline || locations[0].Latitude != msg.Latitude {
		t.Fatalf("lost last fix after instance change: %v %+v", err, locations)
	}
	msg.Timestamp = time.Now()
	msg.SpeedKmh = -1
	if err := h1.Broadcast(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	locations, err = h2.Snapshot(context.Background(), msg.RideID, true, true)
	if err != nil || len(locations) != 1 || locations[0].SpeedKmh != -1 || locations[0].Latitude != 0 || locations[0].Longitude != 0 {
		t.Fatalf("explicit stop retained coordinates: %v %+v", err, locations)
	}
}

func TestClockSynchronizesSkewedClientsWithoutAcceptingStaleFrames(t *testing.T) {
	server, token := newRealtimeTestServer(t)
	resp, err := http.Get(server.URL + "/api/v1/ws/clock")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var clock struct {
		ServerTime time.Time `json:"server_time"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(resp.Body).Decode(&clock) != nil || time.Since(clock.ServerTime) < 0 || time.Since(clock.ServerTime) > time.Second || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatal("clock response must contain fresh, uncached server time")
	}
	for _, correction := range []bool{false, true} {
		stamp := clock.ServerTime.Add(-10 * time.Minute)
		if correction {
			stamp = clock.ServerTime
		}
		body, _ := json.Marshal(LocationBroadcast{RideID: "realtime-ride", Latitude: 9, Longitude: 76, Timestamp: stamp})
		req, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/ws/broadcast", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		result, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		result.Body.Close()
		want := http.StatusBadRequest
		if correction {
			want = http.StatusOK
		}
		if result.StatusCode != want {
			t.Fatalf("corrected=%t status=%d want=%d", correction, result.StatusCode, want)
		}
	}
}

func TestSharingAppearsForLateViewerWithoutKafkaAndStops(t *testing.T) {
	server, token := newRealtimeTestServer(t)
	send := func(speed float64) {
		body := []byte(fmt.Sprintf(`{"ride_id":"realtime-ride","latitude":9,"longitude":76,"speed_kmh":%v}`, speed))
		req, _ := http.NewRequest(http.MethodPost, server.URL+"/api/v1/ws/broadcast", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			t.Fatalf("broadcast status %d", resp.StatusCode)
		}
	}
	send(20)
	resp, err := http.Get(server.URL + "/ws/tracking?ride_id=realtime-ride&token=" + token)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	reader := bufio.NewReader(resp.Body)
	line, err := reader.ReadString('\n')
	if err != nil || !bytes.Contains([]byte(line), []byte(`"user_id":"one"`)) {
		t.Fatalf("new viewer missing rider: %s %v", line, err)
	}
	_, _ = reader.ReadString('\n')
	send(-1)
	line, err = reader.ReadString('\n')
	if err != nil || !bytes.Contains([]byte(line), []byte(`"speed_kmh":-1`)) {
		t.Fatalf("sharing stop missing: %s %v", line, err)
	}
	request, _ := http.NewRequest(http.MethodGet, server.URL+"/api/v1/ws/locations?ride_id=realtime-ride", nil)
	request.Header.Set("Authorization", "Bearer "+token)
	snapshot, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer snapshot.Body.Close()
	var locations []LocationBroadcast
	if json.NewDecoder(snapshot.Body).Decode(&locations) != nil || len(locations) != 0 {
		t.Fatal("snapshot still displays stopped sharing")
	}
	if telemetry.publishBatch(context.Background()) == nil || telemetry.Status().Pending != 1 {
		t.Fatal("offline Kafka was not retained for retry")
	}
}

func TestSSEEndsAtCredentialExpiry(t *testing.T) {
	server, _ := newRealtimeTestServer(t)
	expires := time.Now().Add(2 * time.Second).Truncate(time.Second)
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{Subject: "one", ExpiresAt: jwt.NewNumericDate(expires)}).SignedString([]byte(getConfig().JWTSecret))
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 4 * time.Second}
	response, err := client.Get(server.URL + "/ws/tracking?ride_id=realtime-ride&token=" + token)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		t.Fatalf("status %d", response.StatusCode)
	}
	if _, err := io.ReadAll(response.Body); err != nil {
		t.Fatalf("stream did not close promptly at expiry: %v", err)
	}
	if time.Now().Before(expires) {
		t.Fatal("stream closed before credentials expired")
	}
}

func TestStopWinsSameMillisecondAndRevisionCursorRetainsChanges(t *testing.T) {
	state := newLatestLocations()
	msg := testLocation("one")
	_, _ = state.set(msg)
	first := state.updates(msg.RideID, 0)
	if len(first) != 1 {
		t.Fatal("initial state missing")
	}
	msg.Latitude = 10
	_, _ = state.set(msg)
	updated := state.updates(msg.RideID, first[0].revision)
	if len(updated) != 1 || updated[0].msg.Latitude != 10 {
		t.Fatal("equal-time coordinate update was lost")
	}
	stop := msg
	stop.SpeedKmh = -1
	_, _ = state.set(stop)
	_, _ = state.set(msg)
	if len(state.snapshot(msg.RideID, false)) != 0 {
		t.Fatal("equal-time older position resurrected stopped rider")
	}
	pending := newTelemetryPublisher(testTelemetryWriter{}, 2)
	_ = pending.Enqueue(msg)
	_ = pending.Enqueue(stop)
	_ = pending.Enqueue(msg)
	if pending.pending[locationKey{msg.RideID, msg.UserID}].SpeedKmh != -1 {
		t.Fatal("Kafka queue lost equal-time stop")
	}
}

func TestFreshMembershipCheckBypassesAcceptedCache(t *testing.T) {
	var accepted atomic.Bool
	accepted.Store(true)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"member": accepted.Load(), "status": "ACCEPTED"})
	}))
	defer server.Close()
	t.Setenv("RIDE_SERVICE_URL", server.URL)
	oldHub := hub
	hub = newHub("")
	defer func() { hub = oldHub }()
	if err := verifyRideMembership(context.Background(), "one", "revocation-test"); err != nil {
		t.Fatal(err)
	}
	accepted.Store(false)
	if err := checkRideMembership(context.Background(), "one", "revocation-test", false); err == nil {
		t.Fatal("removed member inherited cached authorization")
	}
}

func TestTelemetryWorkerBacksOffWhileCoalescingNewUpdates(t *testing.T) {
	first := make(chan time.Time, 1)
	ack := make(chan time.Time, 1)
	var calls atomic.Int32
	pending := newTelemetryPublisher(testTelemetryWriter{send: func(ctx context.Context, m ...kafka.Message) error {
		if calls.Add(1) == 1 {
			first <- time.Now()
			return errors.New("offline")
		}
		ack <- time.Now()
		return nil
	}}, 2)
	msg := testLocation("one")
	_ = pending.Enqueue(msg)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); pending.Run(ctx) }()
	defer func() { cancel(); <-done }()
	failedAt := <-first
	for i := 0; i < 1000; i++ {
		msg.Timestamp = msg.Timestamp.Add(time.Microsecond)
		_ = pending.Enqueue(msg)
	}
	select {
	case deliveredAt := <-ack:
		if deliveredAt.Sub(failedAt) < 900*time.Millisecond {
			t.Fatal("new updates bypassed outage backoff")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("pending telemetry was not retried")
	}
}

func TestDisconnectedSharingEmitsOfflineOnceAndRetainsActualFix(t *testing.T) {
	state := newLatestLocations()
	msg := testLocation("one")
	msg.Timestamp = time.Now().Add(-locationTTL - time.Second)
	_, _ = state.set(msg)
	events := state.updates(msg.RideID, 0)
	if len(events) != 1 || !events[0].msg.Offline || events[0].msg.Latitude != msg.Latitude || events[0].msg.Longitude != msg.Longitude || !events[0].msg.Timestamp.Equal(msg.Timestamp) {
		t.Fatal("disconnection must retain the actual fix and its timestamp")
	}
	if len(state.updates(msg.RideID, events[0].revision)) != 0 {
		t.Fatal("expired stop was repeatedly emitted")
	}
	if len(state.snapshot(msg.RideID, false)) != 0 {
		t.Fatal("expired rider remained in the live snapshot")
	}
	if snapshot := state.snapshot(msg.RideID, false, true); len(snapshot) != 1 || !snapshot[0].Offline {
		t.Fatal("last-known snapshot lost the disconnected rider")
	}
	resumed := msg
	resumed.Timestamp = time.Now()
	_, _ = state.set(resumed)
	if snapshot := state.snapshot(msg.RideID, false, true); len(snapshot) != 1 || snapshot[0].Offline {
		t.Fatal("resumed sharing remained offline")
	}
}

func TestBinaryInvalidTelemetryClosesWithExplicitPolicyReason(t *testing.T) {
	for _, kind := range []string{"NaN", "future"} {
		t.Run(kind, func(t *testing.T) {
			server, token := newRealtimeTestServer(t)
			conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/api/v1/ws/ingest?token="+token, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			msg := &proto.LocationUpdate{UserId: "one", RideId: "realtime-ride", Latitude: 9, Longitude: 76, Timestamp: time.Now().UnixMilli()}
			if kind == "NaN" {
				msg.Latitude = math.NaN()
			} else {
				msg.Timestamp = time.Now().Add(time.Hour).UnixMilli()
			}
			payload, err := pb.Marshal(msg)
			if err != nil {
				t.Fatal(err)
			}
			if err = conn.WriteMessage(websocket.BinaryMessage, payload); err != nil {
				t.Fatal(err)
			}
			_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
			_, _, err = conn.ReadMessage()
			var closed *websocket.CloseError
			if !errors.As(err, &closed) || closed.Code != websocket.ClosePolicyViolation {
				t.Fatalf("invalid telemetry was not explicitly rejected: %v", err)
			}
		})
	}
}

func BenchmarkLatestFanout(b *testing.B) {
	b.Setenv("WS_MAX_STREAMS_PER_RIDE", fmt.Sprint(maxInstanceStreams))
	b.Setenv("WS_FANOUT_WINDOW_MS", "0")
	for _, count := range []int{100, maxInstanceStreams} {
		b.Run(fmt.Sprint(count), func(b *testing.B) {
			h := newHub("")
			for i := 0; i < count; i++ {
				if !h.Register(&SSEClient{ride: "bench", ch: make(chan LocationBroadcast, 1)}) {
					b.Fatal("benchmark did not admit every viewer")
				}
			}
			msg := LocationBroadcast{RideID: "bench", UserID: "one", Latitude: 9, Longitude: 76, Timestamp: time.Now()}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				msg.Timestamp = msg.Timestamp.Add(time.Microsecond)
				_ = h.DispatchLocal("bench", msg)
			}
		})
	}
}

func TestSSEOptInPulseDoesNotCreateFix(t *testing.T) {
	server, token := newRealtimeTestServer(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", server.URL+"/ws/tracking?ride_id=realtime-ride&pulse=1", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	reader := bufio.NewReader(resp.Body)
	for i := 0; i < 2; i++ {
		for _, want := range []string{"event: pulse\n", "data: {}\n", "\n"} {
			if line, err := reader.ReadString('\n'); err != nil || line != want {
				t.Fatalf("pulse %d invalid: %v", i, err)
			}
		}
	}
	if len(hub.locations.snapshot("realtime-ride", true, true)) != 0 {
		t.Fatal("pulse created position")
	}
}

func TestReconcileWithoutPubSubNotification(t *testing.T) {
	mr := miniredis.RunT(t)
	h := newHub(mr.Addr())
	defer h.Close()
	msg := testLocation("one")
	c := &SSEClient{ride: msg.RideID, ch: make(chan LocationBroadcast, 1)}
	if !h.Register(c) {
		t.Fatal("registration failed")
	}
	defer h.Unregister(c)
	stop := msg
	stop.SpeedKmh = -1
	stop.Latitude, stop.Longitude = 0, 0
	payload, _ := json.Marshal(stop)
	mr.HSet(liveKeys(msg.RideID)[0], msg.UserID, string(payload))
	select {
	case got := <-c.ch:
		if got.SpeedKmh != -1 {
			t.Fatal("missing stop")
		}
	case <-time.After(4 * time.Second):
		t.Fatal("silent gap never repaired")
	}
	if err := h.DispatchLocal(msg.RideID, msg); err != nil {
		t.Fatal(err)
	}
	if len(h.locations.snapshot(msg.RideID, false)) != 0 {
		t.Fatal("delayed fix revived stop")
	}
}

func TestSharedViewIsImmutableAndAgeIsPerWrite(t *testing.T) {
	s := newLatestLocations()
	msg := testLocation("one")
	s.set(msg)
	old := s.updates(msg.RideID, 0)[0]
	msg.Latitude++
	s.set(msg)
	if old.msg.Latitude == msg.Latitude || len(s.updates(msg.RideID, old.revision)) != 1 {
		t.Fatal("invalidated cursor")
	}
	var dst []byte
	for i := 1; i <= 2; i++ {
		var err error
		dst, err = old.frame(dst, msg.Timestamp.Add(time.Duration(i)*time.Second))
		var got LocationBroadcast
		if err != nil || json.Unmarshal(bytes.TrimSpace(bytes.TrimPrefix(dst, []byte("data: "))), &got) != nil || got.AgeSeconds != float64(i) || got.Latitude != old.msg.Latitude {
			t.Fatal("shared frame has invalid age or location")
		}
	}
}

func TestWindowDrainsAllRidersAndStopsImmediately(t *testing.T) {
	t.Setenv("WS_FANOUT_WINDOW_MS", "20")
	h := newHub("")
	defer h.Close()
	first := testLocation("one")
	c := &SSEClient{ride: first.RideID, ch: make(chan LocationBroadcast, 1)}
	if !h.Register(c) {
		t.Fatal("register")
	}
	defer h.Unregister(c)
	h.DispatchLocal(c.ride, first)
	h.DispatchLocal(c.ride, testLocation("two"))
	select {
	case <-c.ch:
	case <-time.After(time.Second):
		t.Fatal("window never drained")
	}
	if len(h.locations.updates(c.ride, 0)) != 2 {
		t.Fatal("window missed rider")
	}
	first.SpeedKmh = -1
	h.DispatchLocal(c.ride, first)
	select {
	case msg := <-c.ch:
		if msg.SpeedKmh != -1 {
			t.Fatal("not a stop")
		}
	default:
		t.Fatal("stop delayed by window")
	}
}

func TestCompactStreamPreservesStopAndOfflineAge(t *testing.T) {
	msg := testLocation("one")
	msg.Heading = 270
	msg.SpeedKmh = 30
	state := newLocationState(msg, 1)
	var got LocationBroadcast
	if json.Unmarshal(bytes.TrimSpace(bytes.TrimPrefix(state.compactFrame(false), []byte("data: "))), &got) != nil || got.RideID != "" || !got.Timestamp.Equal(msg.Timestamp) || got.UserID != msg.UserID || got.Heading != 270 || got.SpeedKmh != 30 {
		t.Fatal("invalid negotiated fields")
	}
	msg.Offline = true
	if newLocationState(msg, 2).compactFrame(false) != nil {
		t.Fatal("offline event lost age")
	}
	msg.Offline = false
	msg.SpeedKmh = -1
	if newLocationState(msg, 3).compactFrame(false) != nil {
		t.Fatal("stop event lost full representation")
	}
}

func TestFullCacheStillReconcilesStops(t *testing.T) {
	mr := miniredis.RunT(t)
	h := newHub(mr.Addr())
	defer h.Close()
	msg := testLocation("one")
	h.locations.set(msg)
	for i := 1; i < maxLocalLocations; i++ {
		filler := testLocation(fmt.Sprint(i))
		filler.RideID = "other"
		h.locations.set(filler)
	}
	for _, user := range []string{"new", "one", "expired"} {
		update := testLocation(user)
		if user != "new" {
			update.SpeedKmh = -1
		}
		if user == "expired" {
			update.Timestamp = update.Timestamp.Add(-time.Hour)
		}
		data, _ := json.Marshal(update)
		mr.HSet(liveKeys(msg.RideID)[0], user, string(data))
	}
	if err := h.refreshRide(context.Background(), msg.RideID); !errors.Is(err, errLocationCapacity) {
		t.Fatalf("missing capacity signal: %v", err)
	}
	if len(h.locations.snapshot(msg.RideID, false)) != 0 {
		t.Fatal("missed stop for cached rider")
	}
}

func TestInitialStreamOmitsRemovedFreshRider(t *testing.T) {
	server, token := newRealtimeTestServer(t)
	for _, user := range []string{"removed", "one"} {
		if err := hub.DispatchLocal("realtime-ride", testLocation(user)); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", server.URL+"/ws/tracking?ride_id=realtime-ride&compact=1", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	line, err := bufio.NewReader(resp.Body).ReadString('\n')
	if err != nil || !strings.Contains(line, `"user_id":"one"`) {
		t.Fatal("initial event included removed sender or lost current member")
	}
}

func TestRoomViewBatchIsOrderedAndDoesNotChangeEarlierReaders(t *testing.T) {
	s := newLatestLocations()
	a, b, c := testLocation("a"), testLocation("b"), testLocation("c")
	for _, msg := range []LocationBroadcast{a, b, c} {
		s.set(msg)
	}
	old := s.updates(a.RideID, 0)
	cursor := old[2].revision
	for _, msg := range []LocationBroadcast{b, a, b} {
		msg.Latitude += float64(s.revision)
		msg.Timestamp = msg.Timestamp.Add(time.Duration(s.revision) * time.Millisecond)
		s.set(msg)
	}
	changed := s.updates(a.RideID, cursor)
	if len(changed) != 2 || changed[0].msg.UserID != "a" || changed[1].msg.UserID != "b" || changed[0].revision >= changed[1].revision {
		t.Fatal("burst lost a peer or returned superseded fixes")
	}
	if old[0].msg.UserID != "a" || old[1].msg.UserID != "b" || old[2].msg.UserID != "c" || old[1].msg.Latitude != b.Latitude {
		t.Fatal("changed an earlier reader's view")
	}
	stop := changed[1].msg
	stop.SpeedKmh = -1
	s.set(stop)
	newest := s.updates(a.RideID, changed[1].revision)
	if len(newest) != 1 || newest[0].msg.SpeedKmh != -1 || changed[1].msg.SpeedKmh == -1 {
		t.Fatal("stop must not be delayed or overwrite an immutable view")
	}
}

func TestRoomViewRespectsEarlierFreshnessDeadline(t *testing.T) {
	s := newLatestLocations()
	a, b := testLocation("a"), testLocation("b")
	b.Timestamp = b.Timestamp.Add(-time.Second * 20)
	s.set(a)
	s.set(b)
	s.updates(a.RideID, 0)
	b.Timestamp = b.Timestamp.Add(time.Second)
	s.set(b)
	if s.views[b.RideID].expires.After(b.Timestamp.Add(liveFreshness)) {
		t.Fatal("replacement extended the deadline")
	}
	newRider := testLocation("c")
	newRider.Timestamp = time.Now().Add(-liveFreshness - time.Second)
	s.set(newRider)
	all := s.updates(a.RideID, 0)
	if len(all) != 3 || !all[2].msg.Offline || all[2].compactFrame(false) != nil {
		t.Fatal("stale rider escaped the offline transition")
	}
}

func TestConcurrentFullFrameEncoding(t *testing.T) {
	msg := testLocation("rider")
	state := newLocationState(msg, 1)
	if state.prefix != nil {
		t.Fatal("full payload built for compact-only readers")
	}
	for i := 1; i <= 8; i++ {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			t.Parallel()
			payload, err := state.frame(nil, msg.Timestamp.Add(time.Duration(i)*time.Second))
			var got LocationBroadcast
			if err != nil || json.Unmarshal(bytes.TrimSpace(bytes.TrimPrefix(payload, []byte("data: "))), &got) != nil || got.AgeSeconds != float64(i) || got.RideID != msg.RideID {
				t.Fatal("per-viewer age changed")
			}
		})
	}
}
