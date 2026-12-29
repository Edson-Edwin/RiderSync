// Local open-loop tracking load. The Python supervisor supplies ephemeral
// loopback ports and synthetic members on stdin. Only aggregates leave here.
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"
)

type rider struct {
	User, Token, Ride string
	Port, Alternate   int
}

func (r rider) request(ctx context.Context, method, path string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, "http://127.0.0.1:"+strconv.Itoa(r.Port)+path, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+r.Token)
	req.Header.Set("Content-Type", "application/json")
	return client.Do(req)
}

var client = &http.Client{
	Transport:     &http.Transport{MaxIdleConns: 512, MaxIdleConnsPerHost: 128},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type location struct {
	Speed     float64   `json:"speed_kmh"`
	Heading   float64   `json:"heading"`
	Accuracy  float64   `json:"accuracy"`
	User      string    `json:"user_id"`
	Ride      string    `json:"ride_id"`
	Timestamp time.Time `json:"timestamp"`
	Latitude  float64   `json:"latitude"`
	Longitude float64   `json:"longitude"`
}

func fix(r rider, i, seq int, at time.Time) location {
	return location{User: r.User, Ride: r.Ride, Timestamp: at.UTC(), Latitude: 10 + float64(seq)*0.0001, Longitude: 76 + float64(i)*0.00001, Speed: 40, Heading: 359, Accuracy: 7.5}
}

func (m location) matches(expected location) bool {
	return m.Latitude == expected.Latitude && m.Longitude == expected.Longitude && m.Speed == expected.Speed && m.Heading == expected.Heading && m.Accuracy == expected.Accuracy
}

type histogram [5002]int

func (h *histogram) add(d time.Duration) { h[min(max(0, d.Milliseconds()), 5000)+1]++ }
func (h *histogram) percent(n, p int) int {
	if n == 0 {
		return -1
	}
	want := (n*p + 99) / 100
	for i, count := range h {
		want -= count
		if want <= 0 {
			return i
		}
	}
	return -1
}

type counts struct {
	Received, Duplicate, Reordered, Foreign, Invalid, StreamFailures, LatestMissed, Over500ms int
}
type viewer struct {
	counts
	bytes                               int64
	tupleFrames, tupleFixes             int
	latency                             histogram
	latest                              []int
	replayPending                       []bool
	replays, cutoverMissing, recoveryMs int
}

func (v *viewer) record(sender, seq int, delay time.Duration) {
	if seq == v.latest[sender] {
		v.Duplicate++
		return
	}
	if seq < v.latest[sender] {
		v.Reordered++
		return
	}
	v.latest[sender] = seq
	v.Received++
	v.latency.add(delay)
	if delay > 500*time.Millisecond {
		v.Over500ms++
	}
}

type config struct {
	Riders                  []rider
	Overlap                 []extraView
	Rounds, Size, FailAfter int
	Batch                   bool
	Authority               bool
}

// Overlapping connections reuse an existing member. Only the original
// publishers upload, and every stream gets independent sequence tracking.
type extraView struct{ Index, Port, Alternate int }
type subscription struct {
	rider
	index int
}

func (c *config) subscriptions() ([]subscription, error) {
	streams := make([]subscription, 0, len(c.Riders)+len(c.Overlap))
	for i, r := range c.Riders {
		streams = append(streams, subscription{r, i})
	}
	for _, extra := range c.Overlap {
		if extra.Index < 0 || extra.Index >= len(c.Riders) || extra.Port <= 0 {
			return nil, fmt.Errorf("invalid overlap")
		}
		r := c.Riders[extra.Index]
		r.Port, r.Alternate = extra.Port, extra.Alternate
		streams = append(streams, subscription{r, extra.Index})
	}
	return streams, nil
}

func (c *config) streamPath(ride string) string {
	path := "/ws/tracking?pulse=1&compact=1&ride_id=" + ride
	if c.Batch {
		path += "&batch=2"
	}
	return path
}

// A tuple inherits only the subscription's ride. Do not silently accept a
// truncated fix, an extra field, or an invalid observation time.
func tupleLocation(fields []any) (location, bool) {
	if len(fields) != 7 {
		return location{}, false
	}
	user, u := fields[0].(string)
	stamp, t := fields[1].(string)
	lat, a := fields[2].(float64)
	lon, b := fields[3].(float64)
	speed, c := fields[4].(float64)
	heading, d := fields[5].(float64)
	accuracy, e := fields[6].(float64)
	at, err := time.Parse(time.RFC3339Nano, stamp)
	if !u || user == "" || !t || err != nil || !a || !b || !c || !d || (!e && fields[6] != nil) {
		return location{}, false
	}
	return location{User: user, Timestamp: at, Latitude: lat, Longitude: lon, Speed: speed, Heading: heading, Accuracy: accuracy}, true
}

func (v *viewer) readFrame(line []byte, c *config, i int, users map[string]int, now, start time.Time) {
	if !bytes.HasPrefix(line, []byte("data: ")) || bytes.Equal(line, []byte("data: {}")) {
		return
	}
	// Count framing once, including the terminating blank line. Use the
	// arrival of this entire line as the delivery time for each member.
	v.bytes += int64(len(line) + 2)
	payload := bytes.TrimSpace(line[6:])
	if c.Batch && len(payload) > 0 && payload[0] == '[' {
		var values []any
		if json.Unmarshal(payload, &values) != nil || len(values) == 0 {
			v.Invalid++
			return
		}
		v.tupleFrames++
		if _, single := values[0].(string); single {
			v.readTuple(values, c, i, users, now, start)
			return
		}
		for _, item := range values {
			fields, _ := item.([]any)
			v.readTuple(fields, c, i, users, now, start)
		}
		return
	}
	var msg location
	if json.Unmarshal(payload, &msg) != nil {
		v.Invalid++
		return
	}
	v.readFix(msg, c, i, users, now, start)
}

func (v *viewer) readTuple(fields []any, c *config, i int, users map[string]int, now, start time.Time) {
	msg, ok := tupleLocation(fields)
	if !ok {
		v.Invalid++
		return
	}
	v.tupleFixes++
	v.readFix(msg, c, i, users, now, start)
}

func (v *viewer) readFix(msg location, c *config, i int, users map[string]int, now, start time.Time) {
	j, exists := users[msg.User]
	if !exists || (msg.Ride != "" && msg.Ride != c.Riders[i].Ride) || j/c.Size != i/c.Size {
		v.Foreign++
		return
	}
	elapsed := msg.Timestamp.Sub(start) - c.offset(j)
	if elapsed < 0 || elapsed%time.Second != 0 || elapsed >= time.Duration(c.Rounds)*time.Second || now.Before(msg.Timestamp) {
		v.Invalid++
		return
	}
	seq := int(elapsed / time.Second)
	if !msg.matches(fix(c.Riders[j], j, seq, msg.Timestamp)) {
		v.Invalid++
		return
	}
	if j != i {
		v.observe(j%c.Size, i%c.Size, seq+1, c.FailAfter, now, start, msg.Timestamp)
	}
}

func (c *config) offset(i int) time.Duration {
	// Distribute each ride across the whole second.
	slot := (i%c.Size)*(len(c.Riders)/c.Size) + i/c.Size
	return time.Duration(slot) * time.Second / time.Duration(len(c.Riders))
}

// Sequences are one-based. A sequence of T + 2 is scheduled at or after
// second T + 1, by which time the supervisor must have confirmed the kill.
func (v *viewer) observe(sender, self, seq, failure int, now, start, timestamp time.Time) {
	if v.replayPending != nil && v.replayPending[sender] {
		v.replayPending[sender] = false
		if seq == v.latest[sender] {
			v.replays++
			return
		}
	}
	if failure > 0 {
		// Only discount gaps in the last in-flight second and five seconds of recovery.
		lo, hi := max(v.latest[sender]+1, failure), min(seq-1, failure+5)
		v.cutoverMissing += max(0, hi-lo+1)
	}
	v.record(sender, seq, now.Sub(timestamp))
	if v.replayPending == nil || v.recoveryMs != 0 || seq < failure+2 {
		return
	}
	for j, last := range v.latest {
		if j != self && last < failure+2 {
			return
		}
	}
	v.recoveryMs = int(now.Sub(start.Add(time.Duration(failure)*time.Second)).Milliseconds()) + 1
}

type writer struct{ misses, errors, late, retries int }

func (c *config) payload(i, seq int, at time.Time) []byte {
	msg := struct {
		location
		Session string `json:"sharing_session,omitempty"`
		Start   bool   `json:"start_sharing,omitempty"`
	}{location: fix(c.Riders[i], i, seq, at)}
	if c.Authority {
		msg.Session = c.Riders[i].User
		msg.Start = seq == 0
	}
	payload, _ := json.Marshal(msg)
	return payload
}

func (c *config) upload(i int, start time.Time, w *writer) {
	r := c.Riders[i]
	for seq := 0; seq < c.Rounds; seq++ {
		at := start.Add(c.offset(i) + time.Duration(seq)*time.Second)
		time.Sleep(time.Until(at))
		lag := time.Since(at)
		if lag > 50*time.Millisecond {
			w.late++
		}
		if lag >= time.Second {
			w.misses++
			continue
		}
		payload := c.payload(i, seq, at)
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		resp, err := r.request(ctx, "POST", "/api/v1/ws/broadcast", bytes.NewReader(payload))
		if seq >= c.FailAfter-1 && r.Alternate != 0 && (err != nil || resp.StatusCode >= 500) {
			if resp != nil {
				resp.Body.Close()
			}
			r.Port, r.Alternate = r.Alternate, 0
			w.retries++
			resp, err = r.request(ctx, "POST", "/api/v1/ws/broadcast", bytes.NewReader(payload))
		}
		if err != nil {
			w.errors++
		} else {
			var ack struct {
				Distributed bool `json:"distributed"`
				Persisted   bool `json:"gps_persisted"`
			}
			if resp.StatusCode != 200 || json.NewDecoder(resp.Body).Decode(&ack) != nil || !ack.Distributed || !ack.Persisted {
				w.errors++
			}
			resp.Body.Close()
		}
		cancel()
	}
}
func run() error {
	var c config
	if err := json.NewDecoder(os.Stdin).Decode(&c); err != nil || c.Size < 2 || len(c.Riders) == 0 || len(c.Riders)%c.Size != 0 || c.Rounds < 1 {
		return fmt.Errorf("invalid fixture")
	}
	n := len(c.Riders)
	users := map[string]int{}
	for i, r := range c.Riders {
		users[r.User] = i
	}
	streams, err := c.subscriptions()
	if err != nil {
		return err
	}
	views := make([]viewer, len(streams))
	writers := make([]writer, n)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var readers, senders sync.WaitGroup
	ready := make(chan bool, len(streams))
	begin := make(chan struct{})
	var start time.Time
	for k, stream := range streams {
		if k%20 == 0 {
			time.Sleep(20 * time.Millisecond)
		}
		readers.Add(1)
		go func() {
			defer readers.Done()
			v := &views[k]
			r, i := stream.rider, stream.index
			v.latest = make([]int, c.Size)
			for {
				resp, err := r.request(ctx, "GET", c.streamPath(r.Ride), nil)
				if err != nil || resp.StatusCode != 200 {
					if resp != nil {
						resp.Body.Close()
					}
					if v.replayPending == nil {
						ready <- false
					} else {
						v.StreamFailures++
					}
					return
				}
				if v.replayPending == nil {
					ready <- true
					select {
					case <-begin:
					case <-ctx.Done():
						resp.Body.Close()
						return
					}
				}
				scanner := bufio.NewScanner(resp.Body)
				for scanner.Scan() {
					v.readFrame(scanner.Bytes(), &c, i, users, time.Now(), start)
				}
				resp.Body.Close()
				if ctx.Err() != nil {
					return
				}
				if r.Alternate == 0 || time.Since(start) < time.Duration(c.FailAfter)*time.Second {
					v.StreamFailures++
					return
				}
				r.Port, r.Alternate = r.Alternate, 0
				v.replayPending = make([]bool, c.Size)
				for j := range v.replayPending {
					v.replayPending[j] = true
				}
				time.Sleep(time.Duration(100+i%200) * time.Millisecond)
			}
		}()
	}
	deadline := time.After(15 * time.Second)
	for range streams {
		select {
		case ok := <-ready:
			if !ok {
				return fmt.Errorf("stream refused")
			}
		case <-deadline:
			return fmt.Errorf("stream setup timeout")
		}
	}
	start = time.Now().Add(200 * time.Millisecond)
	close(begin)
	if c.FailAfter > 0 {
		fmt.Println("READY", start.UnixNano())
	} else {
		fmt.Println("READY")
	}
	for i := range c.Riders {
		senders.Add(1)
		go func() { defer senders.Done(); c.upload(i, start, &writers[i]) }()
	}
	senders.Wait()
	time.Sleep(750 * time.Millisecond)
	cancel()
	readers.Wait()
	var deliveredBytes int64
	var tupleFrames, tupleFixes int
	var total counts
	var lat histogram
	rideLatency := make([]histogram, n/c.Size)
	rideReceived := make([]int, n/c.Size)
	rideSlow := make([]int, n/c.Size)
	var missed, errors, late, retries, replays, affected, recovered, slowest, gaps int
	var recovery histogram
	rideGaps := make([]int, len(rideLatency))
	rideExpected := make([]int, len(rideLatency))
	for k, stream := range streams {
		v, i := &views[k], stream.index
		rideExpected[i/c.Size] += (c.Size - 1) * c.Rounds
		for j, last := range v.latest {
			if j != i%c.Size && last != c.Rounds {
				total.LatestMissed++
			}
		}
		if stream.Alternate != 0 {
			affected++
			if v.recoveryMs > 0 {
				recovered++
				slowest = max(slowest, v.recoveryMs)
				recovery[min(5001, v.recoveryMs)]++
			}
		}
		replays += v.replays
		gaps += v.cutoverMissing
		rideGaps[i/c.Size] += v.cutoverMissing
		deliveredBytes += v.bytes
		tupleFrames += v.tupleFrames
		tupleFixes += v.tupleFixes
		total.Received += v.Received
		total.Duplicate += v.Duplicate
		total.Reordered += v.Reordered
		total.Foreign += v.Foreign
		total.Invalid += v.Invalid
		total.StreamFailures += v.StreamFailures
		total.Over500ms += v.Over500ms
		rideReceived[i/c.Size] += v.Received
		rideSlow[i/c.Size] += v.Over500ms
		for j, count := range v.latency {
			lat[j] += count
			rideLatency[i/c.Size][j] += count
		}
	}
	for _, w := range writers {
		retries += w.retries
		missed += w.misses
		errors += w.errors
		late += w.late
	}
	expected := len(streams) * (c.Size - 1) * c.Rounds
	perRide := make([]int, len(rideLatency))
	failedRides := 0
	for i := range rideLatency {
		perRide[i] = rideLatency[i].percent(rideReceived[i], 95)
		if rideReceived[i]+rideGaps[i] != rideExpected[i] || rideSlow[i]*20 > rideReceived[i] {
			failedRides++
		}
	}
	report := map[string]any{
		"streams":                     len(streams),
		"sse_bytes_per_stream_minute": deliveredBytes * 60 / int64(c.Rounds*len(streams)),
		"sse_bytes_per_rider_minute":  deliveredBytes * 60 / int64(c.Rounds*n),
		"counts":                      total,
		"expected":                    expected,
		"missing":                     expected - total.Received,
		"p95_ms_upper":                lat.percent(total.Received, 95),
		"ride_p95_ms_upper":           perRide,
		"p99_ms_upper":                lat.percent(total.Received, 99),
		"offered":                     n * c.Rounds,
		"missed_sends":                missed,
		"upload_errors":               errors,
		"scheduled_over_50ms_late":    late,
	}
	if c.Batch {
		report["tuple_frames"] = tupleFrames
		report["tuple_fixes"] = tupleFixes
	}
	if c.Authority {
		report["sharing_sessions"] = n
	}
	if c.FailAfter > 0 {
		report["fault_second"] = c.FailAfter
		report["affected"] = affected
		report["recovered"] = recovered
		report["recovery_p95_ms_upper"] = recovery.percent(recovered, 95)
		report["recovery_max_ms_upper"] = slowest
		report["upload_retries"] = retries
		report["snapshot_replays"] = replays
		report["cutover_missing"] = gaps
	}
	if err := json.NewEncoder(os.Stdout).Encode(report); err != nil {
		return err
	}
	if c.FailAfter > 0 && (affected == 0 || recovered != affected || slowest > 5000) {
		return fmt.Errorf("failure recovery gate failed")
	}
	if failedRides != 0 || total.Received+gaps != expected || total.Duplicate+total.Reordered+total.Foreign+total.Invalid+total.StreamFailures+total.LatestMissed+missed+errors > 0 || total.Over500ms*20 > expected || late*100 > n*c.Rounds {
		return fmt.Errorf("quality gate failed")
	}
	return nil
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
