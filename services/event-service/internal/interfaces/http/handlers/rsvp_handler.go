package handlers

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/application/attendee"
)

type RSVPHandler struct {
	service attendee.RSVPService
}

func NewRSVPHandler(service attendee.RSVPService) *RSVPHandler {
	return &RSVPHandler{service: service}
}

func (h *RSVPHandler) RSVP(c *gin.Context) {
	eventIDStr := c.Param("id")
	eventID, err := uuid.Parse(eventIDStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	// Mocking authenticated user ID for now
	userID := uuid.New() 

	status, err := h.service.RSVP(c.Request.Context(), eventID, userID)
	if err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"event_id": eventID,
		"user_id":  userID,
		"status":   status,
	})
}

func (h *RSVPHandler) CancelRSVP(c *gin.Context) {
	eventIDStr := c.Param("id")
	eventID, err := uuid.Parse(eventIDStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	// Mocking authenticated user ID for now
	userID := uuid.New()

	err = h.service.CancelRSVP(c.Request.Context(), eventID, userID)
	if err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "RSVP cancelled"})
}
