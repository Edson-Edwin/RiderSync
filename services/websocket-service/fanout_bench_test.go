package main

import (
	"strconv"
	"testing"
	"time"
)

// Each operation publishes one change in a full room, then drains 100 viewers.
func BenchmarkFullRoom(b *testing.B) {
	s := newLatestLocations()
	msg := testLocation("0")
	for i := 0; i < 100; i++ {
		msg.UserID = strconv.Itoa(i)
		s.set(msg)
	}
	first := s.updates(msg.RideID, 0)
	cursor := first[len(first)-1].revision
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		msg.Timestamp = msg.Timestamp.Add(time.Microsecond)
		s.set(msg)
		var next uint64
		for v := 0; v < 100; v++ {
			changes := s.updates(msg.RideID, cursor)
			if len(changes) != 1 {
				b.Fatal("unexpected update count")
			}
			next = changes[0].revision
		}
		cursor = next
	}
}
