package discovery

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"time"

	"github.com/mmcloughlin/geohash"
	"github.com/redis/go-redis/v9"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/infrastructure/postgres"
)

type DiscoveryService interface {
	DiscoverEvents(ctx context.Context, params event.DiscoveryParams) (event.DiscoveryResult, error)
}

type discoveryService struct {
	repo  event.DiscoveryRepository
	redis *redis.Client
}

func NewDiscoveryService(repo event.DiscoveryRepository, redis *redis.Client) DiscoveryService {
	return &discoveryService{repo: repo, redis: redis}
}

func (s *discoveryService) DiscoverEvents(ctx context.Context, p event.DiscoveryParams) (event.DiscoveryResult, error) {
	// 1. Generate Cache Key using Geohash (Precision 5 is approx 4.9km x 4.9km)
	gh := geohash.EncodeWithPrecision(p.Latitude, p.Longitude, 5)
	
	// Create a stable hash of the filters for the cache key
	filters := fmt.Sprintf("%d|%s|%s|%d|%s", p.RadiusKm, p.SearchTerm, p.Category, p.Limit, p.Cursor)
	filterHash := fmt.Sprintf("%x", sha256.Sum256([]byte(filters)))[:8]
	
	// Time bucket (every 5 minutes to automatically expire old state naturally)
	timeBucket := time.Now().Unix() / 300 
	
	cacheKey := fmt.Sprintf("events:geo:%s:%d:%s", gh, timeBucket, filterHash)

	// 2. Try Redis Cache
	cached, err := s.redis.Get(ctx, cacheKey).Result()
	if err == nil && cached != "" {
		var result event.DiscoveryResult
		if err := json.Unmarshal([]byte(cached), &result); err == nil {
			return result, nil // Cache Hit!
		}
	}

	// 3. Cache Miss - Query PostGIS
	events, err := s.repo.SearchNearby(ctx, p)
	if err != nil {
		return event.DiscoveryResult{}, err
	}

	// 4. Handle Pagination
	result := event.DiscoveryResult{
		Data:    make([]event.DiscoveredEvent, 0),
		HasMore: false,
	}

	if len(events) > p.Limit {
		result.HasMore = true
		events = events[:p.Limit]
	}
	result.Data = events

	if len(events) > 0 {
		last := events[len(events)-1]
		cd := postgres.CursorData{
			StartAt:  last.StartAt,
			Distance: last.DistanceMeters,
			ID:       last.ID.String(),
		}
		cJson, _ := json.Marshal(cd)
		result.NextCursor = base64.StdEncoding.EncodeToString(cJson)
	}

	// 5. Store in Redis asynchronously
	go func() {
		bgCtx := context.Background()
		cBytes, _ := json.Marshal(result)
		s.redis.Set(bgCtx, cacheKey, string(cBytes), 5*time.Minute)
	}()

	return result, nil
}
