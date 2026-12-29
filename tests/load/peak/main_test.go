package main

import (
	"encoding/json"
	"testing"
	"time"
)

func TestOverlapSharesAnIdentityButRoutesIndependently(t *testing.T) {
	c := config{Riders: []rider{{User: "a", Port: 1}, {User: "b", Ride: "ride", Token: "test", Port: 1}}, Overlap: []extraView{{Index: 1, Port: 2, Alternate: 3}}}
	streams, err := c.subscriptions()
	if err != nil || len(streams) != 3 || streams[2].index != 1 || streams[2].Port != 2 || streams[2].Alternate != 3 || streams[2].User != "b" || streams[2].Token != "test" || streams[2].Ride != "ride" || c.Riders[1].Port != 1 {
		t.Fatal("overlap must preserve publisher and use its own routing")
	}
	c.Overlap[0].Index = 2
	if _, err := c.subscriptions(); err == nil {
		t.Fatal("invalid publisher accepted")
	}
}

func TestAuthorityStartsOneSessionPerPublisher(t *testing.T) {
	c := config{Riders: []rider{{User: "a"}, {User: "b"}}, Size: 2}
	for _, enabled := range []bool{false, true} {
		c.Authority = enabled
		for i := range c.Riders {
			for seq := range 2 {
				var fields map[string]any
				if err := json.Unmarshal(c.payload(i, seq, time.Unix(0, 0)), &fields); err != nil {
					t.Fatal(err)
				}
				session, present := fields["sharing_session"]
				start, starts := fields["start_sharing"]
				if present != enabled || present && session != c.Riders[i].User || starts != (enabled && seq == 0) || starts && start != true || fields["user_id"] != c.Riders[i].User {
					t.Fatal("incorrect sharing session")
				}
			}
		}
	}
}

func TestAccountingFlagsLossDelayDuplicatesAndStaleFixes(t *testing.T) {
	v := viewer{latest: make([]int, 2)}
	v.record(1, 1, 10*time.Millisecond)
	v.record(1, 1, 20*time.Millisecond)
	v.record(1, 3, 600*time.Millisecond)
	v.record(1, 2, time.Second)
	if v.Received != 2 || v.Over500ms != 1 || v.Reordered != 1 || v.Duplicate != 1 || v.latency.percent(v.Received, 95) != 601 || v.latest[0] != 0 {
		t.Fatal("driver failed to account for injected faults")
	}
	expected := fix(rider{}, 1, 3, time.Now())
	stale := fix(rider{}, 1, 2, expected.Timestamp)
	if stale.matches(expected) || (location{}).matches(expected) || !expected.matches(expected) {
		t.Fatal("stale position accepted")
	}
}

func TestCutoverRequiresEveryPeerAndAllowsOnlyInitialReplay(t *testing.T) {
	start := time.Unix(0, 0)
	v := viewer{latest: []int{0, 8, 8}, replayPending: []bool{true, true, true}}
	receive := func(sender, seq, ms int) {
		now := start.Add(time.Duration(ms) * time.Millisecond)
		v.observe(sender, 0, seq, 8, now, start, now)
	}
	receive(1, 8, 8800)
	receive(1, 8, 8801)
	receive(1, 10, 9120)
	receive(2, 9, 9200)
	if v.recoveryMs != 0 || v.replays != 1 || v.Duplicate != 1 || v.cutoverMissing != 1 {
		t.Fatal("incorrect snapshot, duplicate or initial gap accounting")
	}
	receive(2, 10, 9430)
	receive(1, 16, 15100)
	if v.recoveryMs != 1431 || v.cutoverMissing != 4 || v.Received != 4 {
		t.Fatal("recovery must be stable and exclude gaps after the deadline")
	}
}

func TestCompactBatchChecksEveryFixAndCountsWireBytesOnce(t *testing.T) {
	c := config{Riders: []rider{{User: "a", Ride: "ride"}, {User: "b", Ride: "ride"}, {User: "c", Ride: "ride"}, {User: "d", Ride: "ride"}}, Rounds: 3, Size: 4, Batch: true}
	start := time.Unix(0, 0).UTC()
	users := map[string]int{"a": 0, "b": 1, "c": 2, "d": 3}
	v := viewer{latest: make([]int, 4)}
	if c.streamPath("ride") != "/ws/tracking?pulse=1&compact=1&ride_id=ride&batch=2" {
		t.Fatal("compact batch was not negotiated")
	}
	single := `data: ["b","1970-01-01T00:00:00.25Z",10,76.00001,40,359,7.5]`
	batch := `data: [["c","1970-01-01T00:00:00.5Z",10,76.00002,40,359,7.5],["d","1970-01-01T00:00:00.75Z",10,76.00003,40,359,7.5]]`
	fallback := `data: {"user_id":"b","timestamp":"1970-01-01T00:00:01.25Z","latitude":10.0001,"longitude":76.00001,"speed_kmh":40,"heading":359,"accuracy":7.5}`
	for _, line := range []string{"event: pulse", "data: {}", single, batch, fallback} {
		v.readFrame([]byte(line), &c, 0, users, start.Add(2*time.Second), start)
	}
	if v.Received != 4 || v.Invalid != 0 || v.tupleFrames != 2 || v.tupleFixes != 3 || v.bytes != int64(len(single)+len(batch)+len(fallback)+6) {
		t.Fatalf("invalid frame counts %+v, %d bytes", v.counts, v.bytes)
	}
	v.readFrame([]byte(`data: [["b","1970-01-01T00:00:01.25Z",10.0001,76.00001,40,359,7.5],["c","1970-01-01T00:00:01.5Z",10.0001,76.00002,40,359,null],["x","1970-01-01T00:00:01.25Z",10,76,40,359,7.5]]`), &c, 0, users, start.Add(2*time.Second), start)
	if v.Duplicate != 1 || v.Invalid != 1 || v.Foreign != 1 || v.Received != 4 {
		t.Fatalf("wrong per-member classification %+v", v.counts)
	}
}

func TestTupleValidationRejectsMalformedAndUnnegotiatedInput(t *testing.T) {
	c := config{Riders: []rider{{User: "a", Ride: "ride"}, {User: "b", Ride: "ride"}}, Rounds: 1, Size: 2, Batch: true}
	start := time.Unix(0, 0)
	v := viewer{latest: make([]int, 2)}
	invalid := []string{`[]`, `[42]`, `["b",false,10,76,40,359,7.5]`, `["b","bad",10,76,40,359,7.5]`, `["b","1970-01-01T00:00:00.5Z",10,76,40,359]`, `["b","1970-01-01T00:00:00.5Z",10,76,40,359,7.5,8]`}
	for _, line := range invalid {
		v.readFrame([]byte("data: "+line), &c, 0, nil, start, start)
	}
	c.Batch = false
	v.readFrame([]byte(`data: ["b","1970-01-01T00:00:00.5Z",10,76.00001,40,359,7.5]`), &c, 0, nil, start, start)
	if v.Invalid != len(invalid)+1 || v.Received != 0 {
		t.Fatalf("accepted malformed frame %+v", v.counts)
	}
}
