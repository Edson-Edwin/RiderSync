package event

import (
	"errors"
	"time"

	"github.com/google/uuid"
)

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

type Location struct {
	Latitude     float64 `json:"latitude"`
	Longitude    float64 `json:"longitude"`
	LocationName string  `json:"location_name,omitempty"`
	Address      string  `json:"address,omitempty"`
	City         string  `json:"city,omitempty"`
	State        string  `json:"state,omitempty"`
	Country      string  `json:"country,omitempty"`
}

type Event struct {
	ID            uuid.UUID  `json:"id"`
	CreatorID     uuid.UUID  `json:"creator_id"`
	Title         string     `json:"title"`
	Description   string     `json:"description"`
	CategoryID    uuid.UUID  `json:"category_id"`
	Status        Status     `json:"status"`
	Visibility    Visibility `json:"visibility"`
	EventType     string     `json:"event_type"`
	StartAt       time.Time  `json:"start_at"`
	EndAt         *time.Time `json:"end_at,omitempty"`
	Location      Location   `json:"location"`
	CoverImageID  *uuid.UUID `json:"cover_image_id,omitempty"`
	Capacity      *int       `json:"capacity,omitempty"`
	AttendeeCount int        `json:"attendee_count"`
	Version       int64      `json:"version"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
	PublishedAt   *time.Time `json:"published_at,omitempty"`
	CancelledAt   *time.Time `json:"cancelled_at,omitempty"`
}

// Validate checks business rules for the Event
func (e *Event) Validate() error {
	if e.Title == "" {
		return errors.New("title is required")
	}
	if e.StartAt.Before(time.Now()) && e.Status != StatusOngoing && e.Status != StatusCompleted {
		return errors.New("start_at must be in the future")
	}
	if e.EndAt != nil && e.EndAt.Before(e.StartAt) {
		return errors.New("end_at must be after start_at")
	}
	if e.Capacity != nil && *e.Capacity <= 0 {
		return errors.New("capacity must be positive")
	}
	if e.Location.Latitude < -90 || e.Location.Latitude > 90 {
		return errors.New("invalid latitude")
	}
	if e.Location.Longitude < -180 || e.Location.Longitude > 180 {
		return errors.New("invalid longitude")
	}
	return nil
}
