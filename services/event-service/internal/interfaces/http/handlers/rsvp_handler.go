package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/application/attendee"
	domainAttendee "github.com/ridersync/event-service/internal/domain/attendee"
	"github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

type RSVPHandler struct {
	service attendee.RSVPService
}

func NewRSVPHandler(service attendee.RSVPService) *RSVPHandler {
	return &RSVPHandler{service: service}
}

// RSVP godoc
// POST /api/v1/events/:id/rsvp  — Requires JWT auth
func (h *RSVPHandler) RSVP(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	eventIDStr := c.Param("id")
	eventID, err := uuid.Parse(eventIDStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	status, err := h.service.RSVP(c.Request.Context(), eventID, userID)
	if err != nil {
		switch {
		case errors.Is(err, event.ErrEventNotFound):
			c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
		case errors.Is(err, domainAttendee.ErrRejectedRegistration):
			c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "status": domainAttendee.StatusRejected})
		case errors.Is(err, domainAttendee.ErrRegistrationClosed), errors.Is(err, domainAttendee.ErrPaidRegistration):
			c.JSON(http.StatusUnprocessableEntity, gin.H{"error": err.Error()})
		default:
			c.JSON(http.StatusServiceUnavailable, gin.H{"error": "Registration could not be confirmed. Refresh before retrying."})
		}
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"event_id": eventID,
		"user_id":  userID,
		"status":   status,
	})
}

// CancelRSVP godoc
// DELETE /api/v1/events/:id/rsvp  — Requires JWT auth
func (h *RSVPHandler) CancelRSVP(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	eventIDStr := c.Param("id")
	eventID, err := uuid.Parse(eventIDStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	if err := h.service.CancelRSVP(c.Request.Context(), eventID, userID); err != nil {
		if errors.Is(err, event.ErrEventNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": event.ErrEventNotFound.Error()})
			return
		}
		if errors.Is(err, domainAttendee.ErrPaidCancellation) || errors.Is(err, domainAttendee.ErrAlreadyAdmitted) || errors.Is(err, domainAttendee.ErrNotRegistered) {
			c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "RSVP cancellation could not be confirmed. Refresh before retrying."})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "RSVP cancelled", "event_id": eventID, "status": domainAttendee.StatusCancelled})
}

// parseIntParam safely parses an int query param with a default value
func parseIntParam(c *gin.Context, key string, defaultVal, min, max int) int {
	str := c.Query(key)
	if str == "" {
		return defaultVal
	}
	val, err := strconv.Atoi(str)
	if err != nil || val < min {
		return min
	}
	if val > max {
		return max
	}
	return val
}
