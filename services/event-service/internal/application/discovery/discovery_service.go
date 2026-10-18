package discovery

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
)

type DiscoveryService interface {
	DiscoverEvents(ctx interface{}, params event.DiscoveryParams) (event.DiscoveryResult, error)
	GetStats(lat, lon float64, radiusKm int, c *gin.Context) (event.StatsResult, error)
	GetPopularLocations(lat, lon float64, radiusKm, limit int, c *gin.Context) ([]event.PopularLocation, error)
}

type discoveryService struct {
	repo  event.DiscoveryRepository
	redis *redis.Client
}

func NewDiscoveryService(repo event.DiscoveryRepository, redis *redis.Client) DiscoveryService {
	return &discoveryService{repo: repo, redis: redis}
}

func (s *discoveryService) DiscoverEvents(ctxI interface{}, p event.DiscoveryParams) (event.DiscoveryResult, error) {
	ctx := ctxI.(context.Context)

	// Build cache key
	var cacheKey string
	if p.HasLocation {
		cacheKey = discoveryCacheKey(p)
	}

	// Try Redis cache (skip if user-personalized)
	cacheable := cacheKey != "" && s.redis != nil && p.UserID.String() == "00000000-0000-0000-0000-000000000000"
	if cacheable {
		cached, err := s.redis.Get(ctx, cacheKey).Result()
		if err == nil && cached != "" {
			var result event.DiscoveryResult
			if err := json.Unmarshal([]byte(cached), &result); err == nil {
				return result, nil
			}
		}
	}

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

	// Cache async (only non-personalized results)
	if cacheable {
		go func() {
			bgCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			cBytes, _ := json.Marshal(result)
			s.redis.Set(bgCtx, cacheKey, string(cBytes), 2*time.Minute)
		}()
	}

	return result, nil
}

func (s *discoveryService) GetStats(lat, lon float64, radiusKm int, c *gin.Context) (event.StatsResult, error) {
	return s.repo.GetStats(c.Request.Context(), lat, lon, radiusKm)
}

func (s *discoveryService) GetPopularLocations(lat, lon float64, radiusKm, limit int, c *gin.Context) ([]event.PopularLocation, error) {
	return s.repo.GetPopularLocations(c.Request.Context(), lat, lon, radiusKm, limit)
}

func discoveryCacheKey(p event.DiscoveryParams) string {
	filters, _ := json.Marshal(p)
	return fmt.Sprintf("events:v2:%x", sha256.Sum256(filters))
}
