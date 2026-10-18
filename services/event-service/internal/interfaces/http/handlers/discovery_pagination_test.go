package handlers

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/stretchr/testify/require"
)

type paginationDiscoveryService struct{ params event.DiscoveryParams }

func (s *paginationDiscoveryService) DiscoverEvents(_ interface{}, p event.DiscoveryParams) (event.DiscoveryResult, error) {
	s.params = p
	return event.DiscoveryResult{Data: []event.DiscoveredEvent{}}, nil
}
func (*paginationDiscoveryService) GetStats(float64, float64, int, *gin.Context) (event.StatsResult, error) {
	return event.StatsResult{}, nil
}
func (*paginationDiscoveryService) GetPopularLocations(float64, float64, int, int, *gin.Context) ([]event.PopularLocation, error) {
	return nil, nil
}

func TestDiscoveryPageInput(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, tc := range []struct {
		query  string
		status int
	}{
		{"", http.StatusOK},
		{"?page=0", http.StatusOK},
		{"?page=2&sort=popular&limit=20", http.StatusOK},
		{"?page=-1", http.StatusBadRequest},
		{"?page=100001", http.StatusBadRequest},
		{"?page=invalid", http.StatusBadRequest},
		{"?page=1&cursor=old-cursor", http.StatusBadRequest},
	} {
		t.Run(tc.query, func(t *testing.T) {
			service := &paginationDiscoveryService{}
			r := gin.New()
			r.GET("/events", NewDiscoveryHandler(service).Discover)
			w := httptest.NewRecorder()
			r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/events"+tc.query, nil))
			require.Equal(t, tc.status, w.Code)
			if tc.query == "" {
				require.Nil(t, service.params.Page)
			}
			if tc.query == "?page=2&sort=popular&limit=20" {
				require.NotNil(t, service.params.Page)
				require.Equal(t, 2, *service.params.Page)
				require.Equal(t, event.SortPopular, service.params.Sort)
			}
		})
	}
}
