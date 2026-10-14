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
				if len(cell) == 0 {
					delete(sOld.cells, oldCell)
				}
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
	nearby := make([]LocationUpdate, 0)
	if math.IsNaN(lat) || math.IsNaN(lon) || math.IsNaN(radiusKm) || math.IsInf(lat, 0) || math.IsInf(lon, 0) || math.IsInf(radiusKm, 0) || math.Abs(lat) > 90 || math.Abs(lon) > 180 || radiusKm <= 0 {
		return nearby
	}
	latDelta := radiusKm / 111.0
	minLat, maxLat := math.Max(-90, lat-latDelta), math.Min(90, lat+latDelta)
	cosLat := math.Cos(math.Max(math.Abs(minLat), math.Abs(maxLat)) * math.Pi / 180)
	lonDelta := 180.0
	if cosLat > 0.0001 {
		lonDelta = math.Min(180, radiusKm/(111*cosLat))
	}
	latMin, latMax := int(math.Floor(minLat/gridCellSize)), int(math.Floor(maxLat/gridCellSize))
	lonMin, lonMax := int(math.Floor((lon-lonDelta)/gridCellSize)), int(math.Floor((lon+lonDelta)/gridCellSize))
	visit := func(cellID string) {
		shard := g.getShard(cellID)
		shard.RLock()
		for _, loc := range shard.cells[cellID] {
			if haversineKm(lat, lon, loc.Latitude, loc.Longitude) <= radiusKm {
				nearby = append(nearby, loc)
			}
		}
		shard.RUnlock()
	}
	if (latMax-latMin+1)*(lonMax-lonMin+1) <= 4096 {
		for i := latMin; i <= latMax; i++ {
			for j := lonMin; j <= lonMax; j++ {
				wrapped := ((j+3600)%7200+7200)%7200 - 3600
				visit(fmt.Sprintf("%d:%d", i, wrapped))
				if wrapped == -3600 {
					visit(fmt.Sprintf("%d:%d", i, 3600))
				}
			}
		}
	} else {
		// Large/polar queries inspect occupied cells without allocating a huge grid.
		for _, shard := range g.shards {
			shard.RLock()
			for _, cell := range shard.cells {
				for _, loc := range cell {
					if loc.Latitude >= minLat && loc.Latitude <= maxLat && haversineKm(lat, lon, loc.Latitude, loc.Longitude) <= radiusKm {
						nearby = append(nearby, loc)
					}
				}
			}
			shard.RUnlock()
		}
	}
	return nearby
}

func (g *SpatialGrid) Remove(userID string, lat, lon float64) {
	cellID := getGridCell(lat, lon)
	shard := g.getShard(cellID)
	shard.Lock()
	if cell, ok := shard.cells[cellID]; ok {
		delete(cell, userID)
		if len(cell) == 0 {
			delete(shard.cells, cellID)
		}
	}
	shard.Unlock()
}
