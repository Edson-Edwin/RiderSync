package main

import (
	"fmt"
	"math"
	"sync"
)

const gridCellSize = 0.05 // ~5.5km

type SpatialGrid struct {
	shards [32]*gridShard
}

type gridShard struct {
	sync.RWMutex
	cells map[string]map[string]LocationUpdate
}

func newSpatialGrid() *SpatialGrid {
	g := &SpatialGrid{}
	for i := 0; i < 32; i++ {
		g.shards[i] = &gridShard{
			cells: make(map[string]map[string]LocationUpdate),
		}
	}
	return g
}

func getGridCell(lat, lon float64) string {
	latGrid := int(math.Floor(lat / gridCellSize))
	lonGrid := int(math.Floor(lon / gridCellSize))
	return fmt.Sprintf("%d:%d", latGrid, lonGrid)
}

func getNeighborCells(lat, lon float64) []string {
	latGrid := int(math.Floor(lat / gridCellSize))
	lonGrid := int(math.Floor(lon / gridCellSize))
	var cells []string
	for i := -1; i <= 1; i++ {
		for j := -1; j <= 1; j++ {
			cells = append(cells, fmt.Sprintf("%d:%d", latGrid+i, lonGrid+j))
		}
	}
	return cells
}

func (g *SpatialGrid) getShard(cellID string) *gridShard {
	var hash uint32
	for i := 0; i < len(cellID); i++ {
		hash = hash*31 + uint32(cellID[i])
	}
	return g.shards[hash%32]
}

func (g *SpatialGrid) Set(userID string, loc LocationUpdate, oldLat, oldLon float64, hasOld bool) {
	newCell := getGridCell(loc.Latitude, loc.Longitude)
	
	if hasOld {
		oldCell := getGridCell(oldLat, oldLon)
		if oldCell != newCell {
			sOld := g.getShard(oldCell)
			sOld.Lock()
			if cell, ok := sOld.cells[oldCell]; ok {
				delete(cell, userID)
			}
			sOld.Unlock()
		}
	}

	sNew := g.getShard(newCell)
	sNew.Lock()
	if sNew.cells[newCell] == nil {
		sNew.cells[newCell] = make(map[string]LocationUpdate)
	}
	sNew.cells[newCell][userID] = loc
	sNew.Unlock()
}

func (g *SpatialGrid) GetNearby(lat, lon, radiusKm float64) []LocationUpdate {
	cells := getNeighborCells(lat, lon)
	var nearby []LocationUpdate
	
	for _, cellID := range cells {
		shard := g.getShard(cellID)
		shard.RLock()
		cell, ok := shard.cells[cellID]
		if ok {
			for _, loc := range cell {
				if haversineKm(lat, lon, loc.Latitude, loc.Longitude) <= radiusKm {
					nearby = append(nearby, loc)
				}
			}
		}
		shard.RUnlock()
	}
	return nearby
}

func (g *SpatialGrid) Remove(userID string, lat, lon float64) {
	cellID := getGridCell(lat, lon)
	shard := g.getShard(cellID)
	shard.Lock()
	if cell, ok := shard.cells[cellID]; ok {
		delete(cell, userID)
	}
	shard.Unlock()
}
