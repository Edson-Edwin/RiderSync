package discovery

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"

	"github.com/gin-gonic/gin"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
)

type DiscoveryService interface {
	DiscoverEvents(ctx interface{}, params event.DiscoveryParams) (event.DiscoveryResult, error)
	GetStats(lat, lon float64, radiusKm int, c *gin.Context) (event.StatsResult, error)
	GetPopularLocations(lat, lon float64, radiusKm, limit int, c *gin.Context) ([]event.PopularLocation, error)
}

type discoveryService struct {
	repo event.DiscoveryRepository
}

func NewDiscoveryService(repo event.DiscoveryRepository) DiscoveryService {
	return &discoveryService{repo: repo}
}

func (s *discoveryService) DiscoverEvents(ctxI interface{}, p event.DiscoveryParams) (event.DiscoveryResult, error) {
	ctx := ctxI.(context.Context)

	if p.Page != nil && (*p.Page < 0 || *p.Page > 100000 || p.Cursor != "" || p.Limit < 1 || p.Limit > 50) {
		return event.DiscoveryResult{}, fmt.Errorf("invalid numbered pagination")
	}

	// Query PostGIS
	events, err := s.repo.SearchNearby(ctx, p)
	if err != nil {
		return event.DiscoveryResult{}, err
	}

	// Handle pagination
	result := event.DiscoveryResult{
		Data:    make([]event.DiscoveredEvent, 0),
		HasMore: false,
	}

	if len(events) > p.Limit {
		result.HasMore = true
		events = events[:p.Limit]
	}
	if events != nil {
		result.Data = events
	}
	if p.Page != nil {
		total, err := s.repo.CountNearby(ctx, p)
		if err != nil {
			return event.DiscoveryResult{}, err
		}
		result.Total = total
		pages := (total + p.Limit - 1) / p.Limit
		result.TotalPages = &pages
	}

	if len(events) > 0 {
		last := events[len(events)-1]
		cd := postgres.CursorData{
			StartAt:    last.StartAt,
			Distance:   last.DistanceMeters,
			ID:         last.ID.String(),
			Sort:       p.Sort,
			CreatedAt:  last.CreatedAt,
			Popularity: last.AttendeeCount,
		}
		if cd.Sort == "" || (!p.HasLocation && (cd.Sort == event.SortDistanceAsc || cd.Sort == event.SortDistanceDsc)) {
			cd.Sort = event.SortDateAsc
		}
		cJson, _ := json.Marshal(cd)
		result.NextCursor = base64.StdEncoding.EncodeToString(cJson)
	}

	return result, nil
}

func (s *discoveryService) GetStats(lat, lon float64, radiusKm int, c *gin.Context) (event.StatsResult, error) {
	return s.repo.GetStats(c.Request.Context(), lat, lon, radiusKm)
}

func (s *discoveryService) GetPopularLocations(lat, lon float64, radiusKm, limit int, c *gin.Context) ([]event.PopularLocation, error) {
	return s.repo.GetPopularLocations(c.Request.Context(), lat, lon, radiusKm, limit)
}
