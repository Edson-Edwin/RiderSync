package handlers

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	application "github.com/ridersync/event-service/internal/application/event"
	domain "github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

// CreateEventRequest is the validated input for creating an event
type CreateEventRequest struct {
	Title         string              `json:"title" binding:"required,min=3,max=200"`
	Description   string              `json:"description" binding:"required,min=10"`
	EventType     string              `json:"event_type" binding:"required,oneof=FESTIVAL MEETUP HACKATHON CHARITY DJ PARTY CONCERT OTHERS"`
	StartAt       json.RawMessage     `json:"start_at"`
	EndAt         json.RawMessage     `json:"end_at,omitempty"`
	LocationName  string              `json:"location_name" binding:"required"`
	Address       string              `json:"address"`
	City          string              `json:"city"`
	State         string              `json:"state"`
	Country       string              `json:"country"`
	Latitude      float64             `json:"latitude" binding:"required,min=-90,max=90"`
	Longitude     float64             `json:"longitude" binding:"required,min=-180,max=180"`
	CoverImageURL *string             `json:"cover_image_url"`
	Capacity      json.RawMessage     `json:"capacity,omitempty"`
	Visibility    requestedVisibility `json:"visibility,omitempty"`
	IsPaid        bool                `json:"is_paid"`
	TicketPrice   float64             `json:"ticket_price"`
}

// An omitted visibility keeps the create default or the current setting. Any
// explicit value must name a supported audience, including on legacy clients.
type requestedVisibility domain.Visibility

func (v *requestedVisibility) UnmarshalJSON(data []byte) error {
	var value domain.Visibility
	if err := json.Unmarshal(data, &value); err != nil || !value.Valid() {
		return errors.New("visibility must be PUBLIC, UNLISTED or PRIVATE")
	}
	*v = requestedVisibility(value)
	return nil
}

// patchField distinguishes omitted fields from supplied zero values and rejects null.
type patchField[T any] struct {
	value    T
	supplied bool
}

func (f *patchField[T]) UnmarshalJSON(data []byte) error {
	if bytes.Equal(bytes.TrimSpace(data), []byte("null")) {
		return errors.New("venue and category fields cannot be null")
	}
	f.supplied = true
	return json.Unmarshal(data, &f.value)
}

// UpdateEventRequest for partial updates
type UpdateEventRequest struct {
	Title              *string             `json:"title"`
	Description        *string             `json:"description"`
	StartAt            json.RawMessage     `json:"start_at,omitempty"`
	EndAt              json.RawMessage     `json:"end_at,omitempty"`
	LocationName       patchField[string]  `json:"location_name,omitzero"`
	Address            patchField[string]  `json:"address,omitzero"`
	City               patchField[string]  `json:"city,omitzero"`
	State              patchField[string]  `json:"state,omitzero"`
	Country            patchField[string]  `json:"country,omitzero"`
	Latitude           patchField[float64] `json:"latitude,omitzero"`
	Longitude          patchField[float64] `json:"longitude,omitzero"`
	EventType          patchField[string]  `json:"event_type,omitzero"`
	CoverImageURL      *string             `json:"cover_image_url"`
	Capacity           json.RawMessage     `json:"capacity,omitempty"`
	Status             *string             `json:"status"`
	Visibility         requestedVisibility `json:"visibility,omitempty"`
	ConfirmPublication bool                `json:"confirm_publication,omitempty"`
	IsPaid             *bool               `json:"is_paid"`
	TicketPrice        *float64            `json:"ticket_price"`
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

	startAt, err := decodeEventTime(req.StartAt, "start_at")
	if err != nil {
		writeEventError(c, http.StatusBadRequest, err)
		return
	}
	endAt, err := decodeEventTime(req.EndAt, "end_at")
	if err != nil {
		writeEventError(c, http.StatusBadRequest, err)
		return
	}

	capacity, err := decodeCapacity(req.Capacity)
	if err != nil {
		writeEventError(c, http.StatusBadRequest, err)
		return
	}

	visibility := domain.VisibilityPublic
	if req.Visibility != "" {
		visibility = domain.Visibility(req.Visibility)
	}

	e := &domain.Event{
		CreatorID:   userID,
		Title:       req.Title,
		Description: req.Description,
		EventType:   req.EventType,
		Status:      domain.StatusPublished, // Publish immediately
		Visibility:  visibility,
		StartAt:     *startAt,
		EndAt:       endAt,
		Location: domain.Location{
			Latitude:     req.Latitude,
			Longitude:    req.Longitude,
			LocationName: req.LocationName,
			Address:      req.Address,
			City:         req.City,
			State:        req.State,
			Country:      req.Country,
		},
		Capacity:    capacity,
		IsPaid:      req.IsPaid,
		TicketPrice: req.TicketPrice,
		Version:     1,
	}

	if req.CoverImageURL != nil {
		// Store in the struct — event_repository handles cover_image_url
		e.CoverImageURL = req.CoverImageURL
	}

	if err := h.service.CreateEvent(c.Request.Context(), e); err != nil {
		writeEventError(c, http.StatusUnprocessableEntity, err)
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

	var req *UpdateEventRequest
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if err := decoder.Decode(new(json.RawMessage)); req == nil || err != io.EOF {
		c.JSON(http.StatusBadRequest, gin.H{"error": "expected one event update object"})
		return
	}
	previous := *existing
	if err := req.applyVenue(&existing.Location); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if req.EventType.supplied {
		if req.EventType.value == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "event_type cannot be empty"})
			return
		}
		existing.EventType = req.EventType.value
	}

	// Apply partial updates
	if req.Title != nil {
		existing.Title = *req.Title
	}
	if req.Description != nil {
		existing.Description = *req.Description
	}
	if len(req.StartAt) > 0 {
		startAt, err := decodeEventTime(req.StartAt, "start_at")
		if err != nil {
			writeEventError(c, http.StatusBadRequest, err)
			return
		}
		existing.StartAt = *startAt
	}
	if len(req.EndAt) > 0 {
		endAt, err := decodeEventTime(req.EndAt, "end_at")
		if err != nil {
			writeEventError(c, http.StatusBadRequest, err)
			return
		}
		existing.EndAt = endAt
	}
	if req.CoverImageURL != nil {
		existing.CoverImageURL = req.CoverImageURL
	}
	if len(req.Capacity) != 0 {
		capacity, err := decodeCapacity(req.Capacity)
		if err != nil {
			writeEventError(c, http.StatusBadRequest, err)
			return
		}
		existing.Capacity = capacity
	}
	if req.Status != nil {
		existing.Status = domain.Status(*req.Status)
	}
	if req.Visibility != "" {
		next := domain.Visibility(req.Visibility)
		if existing.Visibility != domain.VisibilityPublic && next == domain.VisibilityPublic && !req.ConfirmPublication {
			c.JSON(http.StatusBadRequest, gin.H{"error": "set confirm_publication to true to make this event public"})
			return
		}
		existing.Visibility = next
	}
	if req.IsPaid != nil {
		existing.IsPaid = *req.IsPaid
	}
	if req.TicketPrice != nil {
		existing.TicketPrice = *req.TicketPrice
	}

	if err := h.service.UpdateEvent(c.Request.Context(), &previous, existing); err != nil {
		if errors.Is(err, domain.ErrVersionConflict) {
			c.JSON(http.StatusConflict, gin.H{"error": "Another organizer edit was saved. Reload the event and try again."})
			return
		}
		writeEventError(c, http.StatusUnprocessableEntity, err)
		return
	}

	c.JSON(http.StatusOK, existing)
}

// An address edit must carry its selected pin so old clients cannot silently
// rename a venue while leaving directions pointed at another city.
func (req UpdateEventRequest) applyVenue(location *domain.Location) error {
	next := *location
	if req.LocationName.supplied {
		if strings.TrimSpace(req.LocationName.value) == "" {
			return errors.New("location_name cannot be blank")
		}
		next.LocationName = req.LocationName.value
	}
	if req.Address.supplied {
		next.Address = req.Address.value
	}
	if req.City.supplied {
		next.City = req.City.value
	}
	if req.State.supplied {
		next.State = req.State.value
	}
	if req.Country.supplied {
		next.Country = req.Country.value
	}
	if req.Latitude.supplied != req.Longitude.supplied || (next != *location && !req.Latitude.supplied) {
		return errors.New("supply latitude and longitude together when changing the venue")
	}
	if req.Latitude.supplied {
		next.Latitude = req.Latitude.value
		next.Longitude = req.Longitude.value
	}
	*location = next
	return nil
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
