package handlers

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

type DiscoveryHandler struct {
	service DiscoveryServiceInterface
}

// DiscoveryServiceInterface abstracts what the handler needs from the discovery service
type DiscoveryServiceInterface interface {
	DiscoverEvents(ctx interface{}, params event.DiscoveryParams) (event.DiscoveryResult, error)
	GetStats(lat, lon float64, radiusKm int, c *gin.Context) (event.StatsResult, error)
	GetPopularLocations(lat, lon float64, radiusKm, limit int, c *gin.Context) ([]event.PopularLocation, error)
}

func NewDiscoveryHandler(service DiscoveryServiceInterface) *DiscoveryHandler {
	return &DiscoveryHandler{service: service}
}

// Discover godoc
// GET /api/v1/events
// Query params: lat, lon, radius_km, search, category, sort, date_start, date_end, cursor, limit
func (h *DiscoveryHandler) Discover(c *gin.Context) {
	params := event.DiscoveryParams{
		RadiusKm: 50,
		Limit:    20,
		Sort:     event.SortDateAsc,
		UserID:   middleware.GetAuthenticatedUserID(c),
	}

	// Parse location (optional)
	latStr := c.Query("lat")
	lonStr := c.Query("lon")
	if latStr != "" && lonStr != "" {
		lat, errLat := strconv.ParseFloat(latStr, 64)
		lon, errLon := strconv.ParseFloat(lonStr, 64)
		if errLat == nil && errLon == nil && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 {
			params.Latitude = lat
			params.Longitude = lon
			params.HasLocation = true
		}
	}

	// Radius (5 to 500 km)
	if r := parseIntParam(c, "radius_km", 50, 5, 500); r != 50 || c.Query("radius_km") != "" {
		params.RadiusKm = r
	}

	// Limit (1 to 50)
	params.Limit = parseIntParam(c, "limit", 20, 1, 50)

	// Search term
	params.SearchTerm = c.Query("search")

	// Category filter
	params.Category = c.Query("category")

	// Sort option
	if sortStr := c.Query("sort"); sortStr != "" {
		switch event.SortOption(sortStr) {
		case event.SortDateAsc, event.SortDateDesc, event.SortDistanceAsc,
			event.SortDistanceDsc, event.SortNewest, event.SortPopular:
			params.Sort = event.SortOption(sortStr)
		}
	}

	// Date filters
	if ds := c.Query("date_start"); ds != "" {
		if t, err := time.Parse(time.RFC3339, ds); err == nil {
			params.StartDate = &t
		} else if t, err := time.Parse("2006-01-02", ds); err == nil {
			params.StartDate = &t
		}
	}
	if de := c.Query("date_end"); de != "" {
		if t, err := time.Parse(time.RFC3339, de); err == nil {
			params.EndDate = &t
		} else if t, err := time.Parse("2006-01-02", de); err == nil {
			// End of day
			endOfDay := time.Date(t.Year(), t.Month(), t.Day(), 23, 59, 59, 0, t.Location())
			params.EndDate = &endOfDay
		}
	}

	// Cursor
	params.Cursor = c.Query("cursor")
	if raw, present := c.GetQuery("page"); present {
		page, err := strconv.Atoi(raw)
		if err != nil || page < 0 || page > 100000 || params.Cursor != "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid page or mixed pagination modes"})
			return
		}
		params.Page = &page
	}

	result, err := h.service.DiscoverEvents(c.Request.Context(), params)
	if errors.Is(err, event.ErrInvalidCursor) {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, result)
}

// GetStats godoc
// GET /api/v1/events/stats
func (h *DiscoveryHandler) GetStats(c *gin.Context) {
	lat := 0.0
	lon := 0.0
	radiusKm := 50

	if latStr := c.Query("lat"); latStr != "" {
		if v, err := strconv.ParseFloat(latStr, 64); err == nil {
			lat = v
		}
	}
	if lonStr := c.Query("lon"); lonStr != "" {
		if v, err := strconv.ParseFloat(lonStr, 64); err == nil {
			lon = v
		}
	}
	radiusKm = parseIntParam(c, "radius_km", 50, 5, 500)

	stats, err := h.service.GetStats(lat, lon, radiusKm, c)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get stats"})
		return
	}
	c.JSON(http.StatusOK, stats)
}

// GetPopularLocations godoc
// GET /api/v1/events/popular-locations
func (h *DiscoveryHandler) GetPopularLocations(c *gin.Context) {
	lat := 0.0
	lon := 0.0
	radiusKm := 100

	if latStr := c.Query("lat"); latStr != "" {
		if v, err := strconv.ParseFloat(latStr, 64); err == nil {
			lat = v
		}
	}
	if lonStr := c.Query("lon"); lonStr != "" {
		if v, err := strconv.ParseFloat(lonStr, 64); err == nil {
			lon = v
		}
	}
	radiusKm = parseIntParam(c, "radius_km", 100, 5, 500)
	limit := parseIntParam(c, "limit", 6, 1, 20)

	locations, err := h.service.GetPopularLocations(lat, lon, radiusKm, limit, c)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get popular locations"})
		return
	}
	if locations == nil {
		locations = []event.PopularLocation{}
	}
	c.JSON(http.StatusOK, gin.H{"locations": locations})
}

// GetCategories godoc
// GET /api/v1/events/categories
func (h *DiscoveryHandler) GetCategories(c *gin.Context) {
	categories := []gin.H{
		{"id": "FESTIVAL", "name": "Festival", "icon": "🎉"},
		{"id": "MEETUP", "name": "Meetups", "icon": "👥"},
		{"id": "HACKATHON", "name": "Hackathon", "icon": "</>"},
		{"id": "CHARITY", "name": "Charity", "icon": "♥"},
		{"id": "DJ", "name": "DJ", "icon": "🎧"},
		{"id": "PARTY", "name": "Party", "icon": "🥳"},
		{"id": "CONCERT", "name": "Concert", "icon": "🎤"},
		{"id": "OTHERS", "name": "Others", "icon": "▦"},
	}
	c.JSON(http.StatusOK, gin.H{"categories": categories})
}

// parseDiscoveryUserID extracts UUID from context or returns Nil
func parseDiscoveryUserID(c *gin.Context) uuid.UUID {
	return middleware.GetAuthenticatedUserID(c)
}
