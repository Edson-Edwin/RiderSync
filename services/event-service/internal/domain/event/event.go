package event

import (
	"errors"
	"math"
	"time"

	"github.com/google/uuid"
)

type FieldError struct {
	Field   string
	Message string
}

func (e *FieldError) Error() string { return e.Message }

type Status string
type Visibility string

const (
	StatusDraft     Status = "DRAFT"
	StatusPublished Status = "PUBLISHED"
	StatusOngoing   Status = "ONGOING"
	StatusCompleted Status = "COMPLETED"
	StatusCancelled Status = "CANCELLED"
	StatusDeleted   Status = "DELETED"

	VisibilityPublic   Visibility = "PUBLIC"
	VisibilityPrivate  Visibility = "PRIVATE"
	VisibilityUnlisted Visibility = "UNLISTED"
)

var ErrEventNotFound = errors.New("event not found")
var ErrVersionConflict = errors.New("EVENT_VERSION_CONFLICT")

func (v Visibility) Valid() bool {
	return v == VisibilityPublic || v == VisibilityUnlisted || v == VisibilityPrivate
}

type Location struct {
	Latitude     float64 `json:"latitude"`
	Longitude    float64 `json:"longitude"`
	LocationName string  `json:"location_name,omitempty"`
	Address      string  `json:"address,omitempty"`
	City         string  `json:"city,omitempty"`
	State        string  `json:"state,omitempty"`
	Country      string  `json:"country,omitempty"`
}

// Event is the core aggregate root
type Event struct {
	ID             uuid.UUID  `json:"id"`
	CreatorID      uuid.UUID  `json:"creator_id"`
	Title          string     `json:"title"`
	Description    string     `json:"description"`
	CategoryID     uuid.UUID  `json:"category_id,omitempty"`
	Status         Status     `json:"status"`
	Visibility     Visibility `json:"visibility"`
	EventType      string     `json:"event_type"`
	StartAt        time.Time  `json:"start_at"`
	EndAt          *time.Time `json:"end_at,omitempty"`
	Location       Location   `json:"location"`
	CoverImageID   *uuid.UUID `json:"cover_image_id,omitempty"`
	CoverImageURL  *string    `json:"cover_image_url,omitempty"`
	Capacity       *int       `json:"capacity"`
	IsPaid         bool       `json:"is_paid"`
	TicketPrice    float64    `json:"ticket_price"`
	AttendeeCount  int        `json:"attendee_count"`
	Version        int64      `json:"version"`
	CreatedAt      time.Time  `json:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at"`
	VenueChangedAt *time.Time `json:"venue_changed_at,omitempty"`
	PublishedAt    *time.Time `json:"published_at,omitempty"`
	CancelledAt    *time.Time `json:"cancelled_at,omitempty"`
	IsJoined       bool       `json:"is_joined"`
	RSVPStatus     string     `json:"rsvp_status"`
	IsBookmarked   bool       `json:"is_bookmarked"`
}

// Validate checks business rules for the Event
func (e *Event) Validate() error {
	switch e.Status {
	case "", StatusDraft, StatusPublished, StatusOngoing, StatusCompleted, StatusCancelled, StatusDeleted:
	default:
		return errors.New("invalid event status")
	}
	if e.Visibility != "" && !e.Visibility.Valid() {
		return errors.New("invalid visibility")
	}
	if e.Title == "" {
		return errors.New("title is required")
	}
	if len(e.Title) < 3 {
		return errors.New("title must be at least 3 characters")
	}
	if e.Description == "" {
		return errors.New("description is required")
	}

	validTypes := map[string]bool{
		"FESTIVAL": true, "MEETUP": true, "HACKATHON": true, "CHARITY": true, "DJ": true, "PARTY": true, "CONCERT": true, "OTHERS": true,
	}
	if e.EventType != "" && !validTypes[e.EventType] {
		return errors.New("invalid event_type")
	}

	if e.EndAt != nil && !e.EndAt.After(e.StartAt) {
		return &FieldError{Field: "end_at", Message: "End must be after start."}
	}
	if e.Capacity != nil && (*e.Capacity <= 0 || *e.Capacity > math.MaxInt32) {
		return &FieldError{Field: "capacity", Message: "Capacity must be a whole number from 1 to 2147483647."}
	}
	if e.IsPaid && e.TicketPrice <= 0 {
		return errors.New("ticket_price must be positive for paid events")
	}
	if e.Location.Latitude < -90 || e.Location.Latitude > 90 {
		return errors.New("invalid latitude")
	}
	if e.Location.Longitude < -180 || e.Location.Longitude > 180 {
		return errors.New("invalid longitude")
	}
	return nil
}
