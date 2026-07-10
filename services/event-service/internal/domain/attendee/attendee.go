package attendee

import (
	"errors"
	"time"

	"github.com/google/uuid"
)

var ErrAlreadyAdmitted = errors.New("A checked-in RSVP cannot be cancelled.")
var ErrPaidCancellation = errors.New("Paid ticket cancellations and refunds are unavailable. Your registration was kept.")
var ErrNotRegistered = errors.New("There is no RSVP to cancel.")

type Status string

const (
	StatusGoing      Status = "GOING"
	StatusWaitlisted Status = "WAITLISTED"
	StatusCancelled  Status = "CANCELLED"
)

type Attendee struct {
	EventID   uuid.UUID `json:"event_id"`
	UserID    uuid.UUID `json:"user_id"`
	Status    Status    `json:"status"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type VenueChange struct {
	ID             uuid.UUID `json:"id"`
	Title          string    `json:"title"`
	LocationName   string    `json:"location_name"`
	City           string    `json:"city"`
	VenueChangedAt time.Time `json:"venue_changed_at"`
}
