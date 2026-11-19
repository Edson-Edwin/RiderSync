package discovery

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/event"
)

type mockDiscoveryRepo struct {
	CountNearbyFunc         func(ctx context.Context, p event.DiscoveryParams) (int, error)
	SearchNearbyFunc        func(ctx context.Context, p event.DiscoveryParams) ([]event.DiscoveredEvent, error)
	GetStatsFunc            func(ctx context.Context, lat, lon float64, radiusKm int) (event.StatsResult, error)
	GetPopularLocationsFunc func(ctx context.Context, lat, lon float64, radiusKm, limit int) ([]event.PopularLocation, error)
}

func (m *mockDiscoveryRepo) CountNearby(ctx context.Context, p event.DiscoveryParams) (int, error) {
	if m.CountNearbyFunc != nil {
		return m.CountNearbyFunc(ctx, p)
	}
	return 0, nil
}

func (m *mockDiscoveryRepo) SearchNearby(ctx context.Context, p event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
	if m.SearchNearbyFunc != nil {
		return m.SearchNearbyFunc(ctx, p)
	}
	return nil, nil
}

func (m *mockDiscoveryRepo) GetStats(ctx context.Context, lat, lon float64, radiusKm int) (event.StatsResult, error) {
	if m.GetStatsFunc != nil {
		return m.GetStatsFunc(ctx, lat, lon, radiusKm)
	}
	return event.StatsResult{}, nil
}

func (m *mockDiscoveryRepo) GetPopularLocations(ctx context.Context, lat, lon float64, radiusKm, limit int) ([]event.PopularLocation, error) {
	if m.GetPopularLocationsFunc != nil {
		return m.GetPopularLocationsFunc(ctx, lat, lon, radiusKm, limit)
	}
	return nil, nil
}

func TestDiscoveryService_DiscoverEvents(t *testing.T) {
	ctx := context.Background()

	tests := []struct {
		name    string
		mock    *mockDiscoveryRepo
		params  event.DiscoveryParams
		wantErr bool
	}{
		{
			name: "signed-in discovery",
			mock: &mockDiscoveryRepo{
				SearchNearbyFunc: func(ctx context.Context, p event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
					return []event.DiscoveredEvent{
						{DistanceMeters: 100},
					}, nil
				},
			},
			params: event.DiscoveryParams{
				HasLocation: false,
				UserID:      uuid.New(),
				Limit:       10,
			},
			wantErr: false,
		},
		{
			name: "repo error",
			mock: &mockDiscoveryRepo{
				SearchNearbyFunc: func(ctx context.Context, p event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
					return nil, errors.New("db error")
				},
			},
			params: event.DiscoveryParams{
				HasLocation: false,
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := NewDiscoveryService(tt.mock)
			_, err := svc.DiscoverEvents(ctx, tt.params)
			if (err != nil) != tt.wantErr {
				t.Errorf("expected error %v, got %v", tt.wantErr, err)
			}
		})
	}
}

func TestDiscoveryService_GetStats(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request, _ = http.NewRequest("GET", "/", nil)

	mock := &mockDiscoveryRepo{
		GetStatsFunc: func(ctx context.Context, lat, lon float64, radiusKm int) (event.StatsResult, error) {
			return event.StatsResult{EventsNearby: 10}, nil
		},
	}
	svc := NewDiscoveryService(mock)

	res, err := svc.GetStats(1.0, 1.0, 10, c)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.EventsNearby != 10 {
		t.Errorf("expected 10, got %d", res.EventsNearby)
	}
}

func TestDiscoveryService_GetPopularLocations(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request, _ = http.NewRequest("GET", "/", nil)

	mock := &mockDiscoveryRepo{
		GetPopularLocationsFunc: func(ctx context.Context, lat, lon float64, radiusKm, limit int) ([]event.PopularLocation, error) {
			return []event.PopularLocation{{City: "Park"}}, nil
		},
	}
	svc := NewDiscoveryService(mock)

	res, err := svc.GetPopularLocations(1.0, 1.0, 10, 5, c)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(res) != 1 {
		t.Errorf("expected 1, got %d", len(res))
	}
}

func TestRepeatedGuestSearchReflectsCurrentEventVisibility(t *testing.T) {
	visible := []event.DiscoveredEvent{{ID: uuid.New()}}
	repo := &mockDiscoveryRepo{
		SearchNearbyFunc: func(context.Context, event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
			return visible, nil
		},
	}
	service := NewDiscoveryService(repo)
	params := event.DiscoveryParams{HasLocation: true, Latitude: 9.9, Longitude: 76.2, Limit: 20}
	before, err := service.DiscoverEvents(context.Background(), params)
	if err != nil || len(before.Data) != 1 {
		t.Fatalf("expected public event, got %+v, %v", before, err)
	}
	visible = nil
	after, err := service.DiscoverEvents(context.Background(), params)
	if err != nil || len(after.Data) != 0 {
		t.Fatalf("expected restricted event to disappear immediately, got %+v, %v", after, err)
	}
}

func TestNumberedPaginationTotalsAndCursorCompatibility(t *testing.T) {
	page := 0
	counted := false
	repo := &mockDiscoveryRepo{
		SearchNearbyFunc: func(context.Context, event.DiscoveryParams) ([]event.DiscoveredEvent, error) {
			return []event.DiscoveredEvent{{ID: uuid.New()}, {ID: uuid.New()}, {ID: uuid.New()}}, nil
		},
		CountNearbyFunc: func(context.Context, event.DiscoveryParams) (int, error) { counted = true; return 41, nil },
	}
	service := NewDiscoveryService(repo)
	result, err := service.DiscoverEvents(context.Background(), event.DiscoveryParams{Limit: 2, Page: &page})
	if err != nil {
		t.Fatal(err)
	}
	if !counted || result.Total != 41 || result.TotalPages == nil || *result.TotalPages != 21 || len(result.Data) != 2 || !result.HasMore {
		t.Fatalf("invalid page metadata: %+v", result)
	}
	counted = false
	result, err = service.DiscoverEvents(context.Background(), event.DiscoveryParams{Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if counted || result.TotalPages != nil {
		t.Fatal("cursor mode must not pay for a count query")
	}
	page = -1
	if _, err := service.DiscoverEvents(context.Background(), event.DiscoveryParams{Limit: 2, Page: &page}); err == nil {
		t.Fatal("negative page accepted")
	}
}
