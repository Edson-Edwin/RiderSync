package main

import (
	"math"
	"testing"
)

func TestSpatialGrid(t *testing.T) {
	grid := newSpatialGrid()

	loc1 := LocationUpdate{
		UserID:    "user1",
		Latitude:  10.0,
		Longitude: 10.0,
	}

	loc2 := LocationUpdate{
		UserID:    "user2",
		Latitude:  10.001,
		Longitude: 10.001,
	}

	loc3 := LocationUpdate{
		UserID:    "user3",
		Latitude:  20.0,
		Longitude: 20.0,
	}

	grid.Set(loc1.UserID, loc1, 0, 0, false)
	grid.Set(loc2.UserID, loc2, 0, 0, false)
	grid.Set(loc3.UserID, loc3, 0, 0, false)

	// Test GetNearby
	nearby := grid.GetNearby(10.0, 10.0, 5.0) // 5km radius
	if len(nearby) != 2 {
		t.Errorf("expected 2 nearby locations, got %d", len(nearby))
	}

	// Update user1 location
	loc1Updated := LocationUpdate{
		UserID:    "user1",
		Latitude:  15.0,
		Longitude: 15.0,
	}
	grid.Set(loc1Updated.UserID, loc1Updated, 10.0, 10.0, true)

	nearbyAfterUpdate := grid.GetNearby(10.0, 10.0, 5.0)
	if len(nearbyAfterUpdate) != 1 {
		t.Errorf("expected 1 nearby location after update, got %d", len(nearbyAfterUpdate))
	}

	// Test Remove
	grid.Remove("user2", 10.001, 10.001)
	nearbyAfterRemove := grid.GetNearby(10.0, 10.0, 5.0)
	if len(nearbyAfterRemove) != 0 {
		t.Errorf("expected 0 nearby locations after remove, got %d", len(nearbyAfterRemove))
	}
}

func TestGetGridCell(t *testing.T) {
	cell := getGridCell(10.0, 20.0)
	expectedLat := int(math.Floor(10.0 / gridCellSize))
	expectedLon := int(math.Floor(20.0 / gridCellSize))
	expectedCell := "200:400"
	if cell != expectedCell {
		t.Errorf("expected cell %s, got %s", expectedCell, cell)
	}
}

func TestGetNeighborCells(t *testing.T) {
	cells := getNeighborCells(10.0, 20.0)
	if len(cells) != 9 {
		t.Errorf("expected 9 neighbor cells, got %d", len(cells))
	}
}
