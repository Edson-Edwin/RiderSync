package handlers

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/ridersync/event-service/internal/application/discovery"
	"github.com/ridersync/event-service/internal/domain/event"
)

type DiscoveryHandler struct {
	service discovery.DiscoveryService
}

func NewDiscoveryHandler(service discovery.DiscoveryService) *DiscoveryHandler {
	return &DiscoveryHandler{service: service}
}

func (h *DiscoveryHandler) Discover(c *gin.Context) {
	// Parse required location parameters
	latStr := c.Query("lat")
	lonStr := c.Query("lon")
	if latStr == "" || lonStr == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "lat and lon are required parameters"})
		return
	}

	lat, errLat := strconv.ParseFloat(latStr, 64)
	lon, errLon := strconv.ParseFloat(lonStr, 64)
	if errLat != nil || errLon != nil || lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid GPS coordinates"})
		return
	}

	// Parse optional parameters
	params := event.DiscoveryParams{
		Latitude:   lat,
		Longitude:  lon,
		RadiusKm:   50, // Default
		Limit:      50, // Maximum allowed
		SearchTerm: c.Query("search"),
		Category:   c.Query("category"),
		Cursor:     c.Query("cursor"),
	}

	if radStr := c.Query("radius_km"); radStr != "" {
		if r, err := strconv.Atoi(radStr); err == nil && r > 0 && r <= 500 {
			params.RadiusKm = r
		}
	}

	if limStr := c.Query("limit"); limStr != "" {
		if l, err := strconv.Atoi(limStr); err == nil && l > 0 && l <= 50 {
			params.Limit = l
		}
	}

	result, err := h.service.DiscoverEvents(c.Request.Context(), params)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "DISCOVERY_FAILED"})
		return
	}

	c.JSON(http.StatusOK, result)
}
