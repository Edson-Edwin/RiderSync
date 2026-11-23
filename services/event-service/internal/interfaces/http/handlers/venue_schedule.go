package handlers

import (
	"encoding/json"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	domain "github.com/ridersync/event-service/internal/domain/event"
)

type venueScheduleRequest struct {
	TimeZone     string  `json:"venue_time_zone"`
	StartWall    *string `json:"start_local"`
	EndWall      *string `json:"end_local"`
	StartInstant *string `json:"start_instant"`
	EndInstant   *string `json:"end_instant"`
}

type venueScheduleEvent struct {
	*domain.Event
	VenueStartAt string `json:"venue_start_at,omitempty"`
	VenueEndAt   string `json:"venue_end_at,omitempty"`
}

func eventScheduleReply(e *domain.Event) venueScheduleEvent {
	response := venueScheduleEvent{Event: e}
	if e.VenueTimeZone == nil {
		return response
	}
	zone, err := domain.LoadVenueTimeZone(*e.VenueTimeZone)
	if err != nil {
		return response
	}
	response.VenueStartAt = domain.FormatVenueCivilTime(e.StartAt, zone)
	if e.EndAt != nil {
		response.VenueEndAt = domain.FormatVenueCivilTime(*e.EndAt, zone)
	}
	return response
}

func decodeVenueTimeZone(raw json.RawMessage) (*string, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	var value string
	if err := json.Unmarshal(raw, &value); err != nil || value == "" {
		return nil, &domain.FieldError{Field: "venue_time_zone", Message: "Choose a named venue time zone."}
	}
	return &value, nil
}

// ResolveVenueSchedule previews the venue wall clock without saving an event.
// The route is authenticated and has no access to stored schedules.
func ResolveVenueSchedule(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	decoder := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 2048))
	decoder.DisallowUnknownFields()
	var req *venueScheduleRequest
	if decoder.Decode(&req) != nil || req == nil || decoder.Decode(new(any)) != io.EOF {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Supply one venue schedule preview object."})
		return
	}
	zone, err := domain.LoadVenueTimeZone(req.TimeZone)
	if err != nil {
		writeEventError(c, http.StatusBadRequest, err)
		return
	}

	result := make(map[string][]domain.VenueTimeCandidate, 2)
	for _, input := range []struct {
		name    string
		wall    *string
		instant *string
	}{{"start", req.StartWall, req.StartInstant}, {"end", req.EndWall, req.EndInstant}} {
		if input.wall == nil && input.instant == nil {
			continue
		}
		choices, err := venueTimeChoices(input.name+"_at", input.wall, input.instant, zone)
		if err != nil {
			writeEventError(c, http.StatusBadRequest, err)
			return
		}
		result[input.name] = choices
	}
	c.JSON(http.StatusOK, result)
}

func venueTimeChoices(field string, wall, instant *string, zone *time.Location) ([]domain.VenueTimeCandidate, error) {
	if wall != nil && instant != nil {
		return nil, &domain.FieldError{Field: field, Message: "Supply either the venue clock time or the saved instant."}
	}
	if wall != nil {
		choices, err := domain.ResolveVenueWallTime(*wall, zone)
		if err != nil {
			return nil, &domain.FieldError{Field: field, Message: "Choose a valid venue date and time."}
		}
		return choices, nil
	}
	value, err := time.Parse(time.RFC3339Nano, *instant)
	if err != nil {
		return nil, &domain.FieldError{Field: field, Message: "Supply a valid time with a UTC offset."}
	}
	return []domain.VenueTimeCandidate{{Instant: value.UTC(), VenueTime: domain.FormatVenueCivilTime(value, zone)}}, nil
}
