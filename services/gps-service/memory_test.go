package main

import (
	"context"
	"math"
	"sync"
	"testing"
	"time"
)

func TestConcurrentRiderMovesLeaveOneSpatialEntry(t *testing.T) {
	store := newGPSStore("")
	defer store.Close()
	var workers sync.WaitGroup
	for i := 0; i < 100; i++ {
		workers.Add(1)
		go func(i int) {
			defer workers.Done()
			if err := store.SaveLocation(context.Background(), LocationUpdate{UserID: "rider", Latitude: float64(i) / 10, Longitude: 76}); err != nil {
				t.Error(err)
			}
		}(i)
	}
	workers.Wait()
	entries, cells := 0, 0
	for _, shard := range store.grid.shards {
		shard.RLock()
		cells += len(shard.cells)
		for _, cell := range shard.cells {
			entries += len(cell)
		}
		shard.RUnlock()
	}
	if entries != 1 || cells != 1 {
		t.Fatalf("retained %d rider entries in %d cells", entries, cells)
	}
}

func TestSpatialRadiusAndEmptyCellCleanup(t *testing.T) {
	grid := newSpatialGrid()
	loc := LocationUpdate{UserID: "rider", Latitude: 0, Longitude: 0.11}
	grid.Set(loc.UserID, loc, 0, 0, false)
	for _, latitude := range []float64{math.NaN(), math.Inf(1), 1e100} {
		if len(grid.GetNearby(latitude, 0, 15)) != 0 {
			t.Fatal("invalid coordinates must not scan spatial cells")
		}
	}
	if len(grid.GetNearby(0, 0, 15)) != 1 {
		t.Fatal("rider inside radius was omitted")
	}
	grid.Remove(loc.UserID, loc.Latitude, loc.Longitude)
	for _, shard := range grid.shards {
		if len(shard.cells) != 0 {
			t.Fatal("empty spatial cell retained")
		}
	}
}

func TestWaypointCacheMemoryBound(t *testing.T) {
	cache := &L1Cache{items: make(map[string]cacheItem)}
	for i := 0; i < maxCacheEntries*3; i++ {
		cache.Set(time.Unix(int64(i), 0).String(), []Waypoint{{Latitude: 1}}, time.Hour)
	}
	if len(cache.items) > maxCacheEntries {
		t.Fatal("waypoint cache is unbounded")
	}
	cache.Set("expired", []Waypoint{{Latitude: 1}}, -time.Second)
	cache.Set("fresh", []Waypoint{}, time.Hour)
	if _, exists := cache.items["expired"]; exists {
		t.Fatal("expired waypoint value retained")
	}
}
