package handlers

import (
	"bytes"
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	application "github.com/ridersync/event-service/internal/application/event"
	domain "github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

// CreateEventRequest is the validated input for creating an event
type CreateEventRequest struct {
	Title         string  `json:"title" binding:"required,min=3,max=200"`
	Description   string  `json:"description" binding:"required,min=10"`
	EventType     string  `json:"event_type" binding:"required,oneof=FESTIVAL MEETUP HACKATHON CHARITY DJ PARTY CONCERT OTHERS"`
	StartAt       string  `json:"start_at" binding:"required"`
	EndAt         *string `json:"end_at"`
	LocationName  string  `json:"location_name" binding:"required"`
	Address       string  `json:"address"`
	City          string  `json:"city"`
	State         string  `json:"state"`
	Country       string  `json:"country"`
	Latitude      float64 `json:"latitude" binding:"required,min=-90,max=90"`
	Longitude     float64 `json:"longitude" binding:"required,min=-180,max=180"`
	CoverImageURL *string `json:"cover_image_url"`
	Capacity      *int    `json:"capacity"`
	Visibility    string  `json:"visibility"`
	IsPaid        bool    `json:"is_paid"`
	TicketPrice   float64 `json:"ticket_price"`
}

// UpdateEventRequest for partial updates
type UpdateEventRequest struct {
	Title         *string         `json:"title"`
	Description   *string         `json:"description"`
	StartAt       *string         `json:"start_at"`
	EndAt         json.RawMessage `json:"end_at,omitempty"`
	LocationName  *string         `json:"location_name"`
	Address       *string         `json:"address"`
	City          *string         `json:"city"`
	CoverImageURL *string         `json:"cover_image_url"`
	Capacity      *int            `json:"capacity"`
	Status        *string         `json:"status"`
	Visibility    *string         `json:"visibility"`
	IsPaid        *bool           `json:"is_paid"`
	TicketPrice   *float64        `json:"ticket_price"`
}

type EventHandler struct {
	service application.EventService
}

func NewEventHandler(service application.EventService) *EventHandler {
	return &EventHandler{service: service}
}

// CreateEvent godoc
// POST /api/v1/events — Requires auth
func (h *EventHandler) CreateEvent(c *gin.Context) {
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	var req CreateEventRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Validate EventType
	validTypes := map[string]bool{
		"FESTIVAL": true, "MEETUP": true, "HACKATHON": true, "CHARITY": true, "DJ": true, "PARTY": true, "CONCERT": true, "OTHERS": true,
	}
	if !validTypes[req.EventType] {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event_type. Must be one of: FESTIVAL, MEETUP, HACKATHON, CHARITY, DJ, PARTY, CONCERT, OTHERS"})
		return
	}

	// Parse times
	startAt, err := parseTime(req.StartAt)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid start_at format. Use ISO 8601."})
		return
	}

	visibility := domain.VisibilityPublic
	if req.Visibility == "PRIVATE" {
		visibility = domain.VisibilityPrivate
	}

	e := &domain.Event{
		CreatorID:   userID,
		Title:       req.Title,
		Description: req.Description,
		EventType:   req.EventType,
		Status:      domain.StatusPublished, // Publish immediately
		Visibility:  visibility,
		StartAt:     startAt,
		Location: domain.Location{
			Latitude:     req.Latitude,
			Longitude:    req.Longitude,
			LocationName: req.LocationName,
			Address:      req.Address,
			City:         req.City,
			State:        req.State,
			Country:      req.Country,
		},
		Capacity:    req.Capacity,
		IsPaid:      req.IsPaid,
		TicketPrice: req.TicketPrice,
		Version:     1,
	}

	if req.CoverImageURL != nil {
		// Store in the struct — event_repository handles cover_image_url
		e.CoverImageURL = req.CoverImageURL
	}

	if req.EndAt != nil {
		if t, err := parseTime(*req.EndAt); err == nil {
			e.EndAt = &t
		}
	}

	if err := h.service.CreateEvent(c.Request.Context(), e); err != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, e)
}

// GetEvent godoc
// GET /api/v1/events/:id
func (h *EventHandler) GetEvent(c *gin.Context) {
	idStr := c.Param("id")
	id, err := uuid.Parse(idStr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID format"})
		return
	}

	userID := middleware.GetAuthenticatedUserID(c)
	e, err := h.service.GetEvent(c.Request.Context(), id, userID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "event not found"})
		return
	}

	c.JSON(http.StatusOK, e)
}

// UpdateEvent godoc
// PATCH /api/v1/events/:id — Requires auth + ownership
func (h *EventHandler) UpdateEvent(c *gin.Context) {
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	existing, err := h.service.GetEvent(c.Request.Context(), id, userID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "event not found"})
		return
	}

	// Authorization: only creator can update
	if existing.CreatorID != userID {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the event creator can update this event"})
		return
	}

	var req UpdateEventRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// Apply partial updates
	if req.Title != nil {
		existing.Title = *req.Title
	}
	if req.Description != nil {
		existing.Description = *req.Description
	}
	if req.StartAt != nil {
		if t, err := parseTime(*req.StartAt); err == nil {
			existing.StartAt = t
		}
	}
	if len(req.EndAt) > 0 {
		if bytes.Equal(bytes.TrimSpace(req.EndAt), []byte("null")) {
			existing.EndAt = nil
		} else {
			var value string
			if err := json.Unmarshal(req.EndAt, &value); err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": "end_at must be a timestamp or null"})
				return
			}
			t, err := parseTime(value)
			if err != nil {
				c.JSON(http.StatusBadRequest, gin.H{"error": "invalid end_at timestamp"})
				return
			}
			existing.EndAt = &t
		}
	}
	if req.LocationName != nil {
		existing.Location.LocationName = *req.LocationName
	}
	if req.Address != nil {
		existing.Location.Address = *req.Address
	}
	if req.City != nil {
		existing.Location.City = *req.City
	}
	if req.CoverImageURL != nil {
		existing.CoverImageURL = req.CoverImageURL
	}
	if req.Capacity != nil {
		existing.Capacity = req.Capacity
	}
	if req.Status != nil {
		existing.Status = domain.Status(*req.Status)
	}
	if req.Visibility != nil {
		existing.Visibility = domain.Visibility(*req.Visibility)
	}
	if req.IsPaid != nil {
		existing.IsPaid = *req.IsPaid
	}
	if req.TicketPrice != nil {
		existing.TicketPrice = *req.TicketPrice
	}

	if err := h.service.UpdateEvent(c.Request.Context(), existing); err != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, existing)
}

// DeleteEvent godoc
// DELETE /api/v1/events/:id — Requires auth + ownership
func (h *EventHandler) DeleteEvent(c *gin.Context) {
	userID := middleware.GetAuthenticatedUserID(c)
	if userID == uuid.Nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "authentication required"})
		return
	}

	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid event ID"})
		return
	}

	existing, err := h.service.GetEvent(c.Request.Context(), id, userID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "event not found"})
		return
	}

	// Authorization: only creator can delete
	if existing.CreatorID != userID {
		c.JSON(http.StatusForbidden, gin.H{"error": "only the event creator can delete this event"})
		return
	}

	if err := h.service.DeleteEvent(c.Request.Context(), id); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to delete event"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "event deleted successfully"})
}
