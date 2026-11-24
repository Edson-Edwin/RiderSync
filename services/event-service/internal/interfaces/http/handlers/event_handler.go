package handlers

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gin-gonic/gin/binding"
	"github.com/google/uuid"
	application "github.com/ridersync/event-service/internal/application/event"
	"github.com/ridersync/event-service/internal/domain/attendee"
	domain "github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/interfaces/http/middleware"
)

// Event text and pin inputs share decoding on create and PATCH. Raw messages
// distinguish a missing coordinate or field from an explicit zero or null.
type eventDetailsInput struct {
	Title        json.RawMessage `json:"title,omitempty"`
	Description  json.RawMessage `json:"description,omitempty"`
	LocationName json.RawMessage `json:"location_name,omitempty"`
	Latitude     json.RawMessage `json:"latitude,omitempty"`
	Longitude    json.RawMessage `json:"longitude,omitempty"`
}

type CreateEventRequest struct {
	eventDetailsInput
	EventType     string              `json:"event_type" binding:"required,oneof=FESTIVAL MEETUP HACKATHON CHARITY DJ PARTY CONCERT OTHERS"`
	StartAt       json.RawMessage     `json:"start_at"`
	EndAt         json.RawMessage     `json:"end_at,omitempty"`
	VenueTimeZone json.RawMessage     `json:"venue_time_zone,omitempty"`
	Address       string              `json:"address"`
	City          string              `json:"city"`
	State         string              `json:"state"`
	Country       string              `json:"country"`
	CoverImageURL *string             `json:"cover_image_url"`
	Capacity      json.RawMessage     `json:"capacity,omitempty"`
	Visibility    requestedVisibility `json:"visibility,omitempty"`
	IsPaid        bool                `json:"is_paid"`
	TicketPrice   json.RawMessage     `json:"ticket_price"`
	Currency      *string             `json:"currency"`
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
	eventDetailsInput
	StartAt            json.RawMessage     `json:"start_at,omitempty"`
	EndAt              json.RawMessage     `json:"end_at,omitempty"`
	VenueTimeZone      json.RawMessage     `json:"venue_time_zone,omitempty"`
	ExpectedVersion    *int64              `json:"expected_version,omitempty"`
	Address            patchField[string]  `json:"address,omitzero"`
	City               patchField[string]  `json:"city,omitzero"`
	State              patchField[string]  `json:"state,omitzero"`
	Country            patchField[string]  `json:"country,omitzero"`
	EventType          patchField[string]  `json:"event_type,omitzero"`
	CoverImageURL      *string             `json:"cover_image_url"`
	Capacity           json.RawMessage     `json:"capacity,omitempty"`
	Status             *string             `json:"status"`
	Visibility         requestedVisibility `json:"visibility,omitempty"`
	ConfirmPublication bool                `json:"confirm_publication,omitempty"`
	IsPaid             *bool               `json:"is_paid"`
	TicketPrice        json.RawMessage     `json:"ticket_price"`
	Currency           *string             `json:"currency"`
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

	publication := domain.Publication{OrganizerID: userID}
	bind := c.ShouldBindJSON
	if keys := c.Request.Header.Values("Idempotency-Key"); len(keys) > 0 {
		if len(keys) != 1 || strings.TrimSpace(keys[0]) == "" || len(keys[0]) > 128 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Supply one nonblank Idempotency-Key of up to 128 bytes."})
			return
		}
		publication.Key = keys[0]
		// The HTTP encoding and JSON object key order can change between retries.
		// Preserve the original number spelling (including overflows) for validation.
		var body map[string]any
		decoder := json.NewDecoder(c.Request.Body)
		decoder.UseNumber()
		if err := decoder.Decode(&body); err != nil || body == nil || decoder.Decode(new(any)) != io.EOF {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Supply an event as a JSON object."})
			return
		}
		canonical, err := json.Marshal(body)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid event JSON."})
			return
		}
		publication.Fingerprint = sha256.Sum256(canonical)
		bind = func(value any) error { return binding.JSON.BindBody(canonical, value) }
	}

	var inputErr error
	e, err := h.service.Publish(c.Request.Context(), publication, func() (*domain.Event, error) {
		var req CreateEventRequest
		inputErr = bind(&req)
		if inputErr != nil {
			return nil, inputErr
		}
		e, err := req.event()
		inputErr = err
		return e, err
	})
	if err != nil {
		switch {
		case errors.Is(err, domain.ErrPublicationConflict):
			writeEventError(c, http.StatusConflict, err)
		case errors.Is(err, domain.ErrPublicationUnavailable):
			writeEventError(c, http.StatusServiceUnavailable, domain.ErrPublicationUnavailable)
		case errors.Is(err, domain.ErrPublicationDeleted):
			writeEventError(c, http.StatusGone, err)
		case inputErr != nil:
			writeEventError(c, http.StatusBadRequest, err)
		default:
			writeEventError(c, http.StatusUnprocessableEntity, err)
		}
		return
	}
	c.JSON(http.StatusCreated, eventScheduleReply(e))
}

func (req CreateEventRequest) event() (*domain.Event, error) {
	startAt, err := decodeEventTime(req.StartAt, "start_at")
	if err != nil {
		return nil, err
	}
	endAt, err := decodeEventTime(req.EndAt, "end_at")
	if err != nil {
		return nil, err
	}

	zone, err := decodeVenueTimeZone(req.VenueTimeZone)
	if err != nil {
		return nil, err
	}

	capacity, err := decodeCapacity(req.Capacity)
	if err != nil {
		return nil, err
	}

	visibility := domain.VisibilityPublic
	if req.Visibility != "" {
		visibility = domain.Visibility(req.Visibility)
	}

	e := &domain.Event{
		EventType:     req.EventType,
		Status:        domain.StatusPublished, // Publish immediately
		Visibility:    visibility,
		StartAt:       *startAt,
		EndAt:         endAt,
		VenueTimeZone: zone,
		Location: domain.Location{
			Address: req.Address,
			City:    req.City,
			State:   req.State,
			Country: req.Country,
		},
		Capacity: capacity,
		IsPaid:   req.IsPaid,
		Version:  1,
	}

	if err := setEventQuote(e, nil, req.TicketPrice, req.Currency); err != nil {
		return nil, err
	}
	if err := req.apply(e, nil); err != nil {
		return nil, err
	}

	if req.CoverImageURL != nil {
		// Store in the struct — event_repository handles cover_image_url
		e.CoverImageURL = req.CoverImageURL
	}

	return e, nil
}

// GetEvent godoc
// GET /api/v1/events/:id
func (h *EventHandler) GetEvent(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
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

	registrationOpen := !e.IsPaid && e.Status == domain.StatusPublished && e.StartAt.After(time.Now()) &&
		(e.Visibility != domain.VisibilityPrivate || (userID != uuid.Nil && e.CreatorID == userID)) &&
		e.RSVPStatus != string(attendee.StatusRejected)
	c.JSON(http.StatusOK, struct {
		venueScheduleEvent
		RegistrationOpen  bool `json:"registration_open"`
		WaitlistAvailable bool `json:"waitlist_available"`
	}{eventScheduleReply(e), registrationOpen, registrationOpen && e.Capacity != nil})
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
	if req.ExpectedVersion != nil && *req.ExpectedVersion != existing.Version {
		c.JSON(http.StatusConflict, gin.H{"error": "Another organizer edit was saved. Reload the event and try again."})
		return
	}
	previous := *existing
	req.applyAddress(&existing.Location)
	if err := req.apply(existing, &previous.Location); err != nil {
		writeEventError(c, http.StatusBadRequest, err)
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
	if len(req.VenueTimeZone) > 0 {
		zone, err := decodeVenueTimeZone(req.VenueTimeZone)
		if err != nil {
			writeEventError(c, http.StatusBadRequest, err)
			return
		}
		existing.VenueTimeZone = zone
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
	if err := setEventQuote(existing, &previous, req.TicketPrice, req.Currency); err != nil {
		writeEventError(c, http.StatusBadRequest, err)
		return
	}

	if err := h.service.UpdateEvent(c.Request.Context(), &previous, existing); err != nil {
		if errors.Is(err, domain.ErrVersionConflict) {
			c.JSON(http.StatusConflict, gin.H{"error": "Another organizer edit was saved. Reload the event and try again."})
			return
		}
		writeEventError(c, http.StatusUnprocessableEntity, err)
		return
	}

	c.JSON(http.StatusOK, eventScheduleReply(existing))
}

func (req UpdateEventRequest) applyAddress(location *domain.Location) {
	if req.Address.supplied {
		location.Address = req.Address.value
	}
	if req.City.supplied {
		location.City = req.City.value
	}
	if req.State.supplied {
		location.State = req.State.value
	}
	if req.Country.supplied {
		location.Country = req.Country.value
	}
}

func (in eventDetailsInput) apply(e *domain.Event, original *domain.Location) error {
	for _, text := range []struct {
		field  string
		raw    json.RawMessage
		target *string
	}{
		{"title", in.Title, &e.Title},
		{"description", in.Description, &e.Description},
		{"location_name", in.LocationName, &e.Location.LocationName},
	} {
		if len(text.raw) == 0 && original != nil {
			continue
		}
		var value *string
		if err := json.Unmarshal(text.raw, &value); err != nil || value == nil {
			return &domain.FieldError{Field: text.field, Message: "Enter a text value for this field."}
		}
		*text.target = strings.TrimSpace(*value)
	}
	if len(in.LocationName) != 0 {
		if err := e.Location.ValidateName(); err != nil {
			return err
		}
	}

	// Creation, a venue rename/move and a pin edit all require both axes.
	if original != nil && len(in.Latitude) == 0 && len(in.Longitude) == 0 {
		before := *original
		if len(in.LocationName) != 0 {
			before.LocationName = strings.TrimSpace(before.LocationName)
		}
		if before == e.Location {
			return nil
		}
	}
	for _, coordinate := range []struct {
		field  string
		raw    json.RawMessage
		target *float64
	}{
		{"latitude", in.Latitude, &e.Location.Latitude},
		{"longitude", in.Longitude, &e.Location.Longitude},
	} {
		var value *float64
		if err := json.Unmarshal(coordinate.raw, &value); err != nil || value == nil {
			return &domain.FieldError{Field: coordinate.field, Message: "Supply a numeric " + coordinate.field + " for the venue pin."}
		}
		*coordinate.target = *value
	}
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
