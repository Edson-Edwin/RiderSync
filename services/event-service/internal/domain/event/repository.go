package event

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

const HostedPageSize = 30

type HostedEvent struct {
	ID         uuid.UUID      `json:"id"`
	Title      string         `json:"title"`
	Visibility Visibility     `json:"visibility"`
	Status     Status         `json:"status"`
	StartAt    time.Time      `json:"start_at"`
	Location   HostedLocation `json:"location"`
}

type HostedLocation struct {
	LocationName string `json:"location_name"`
	City         string `json:"city"`
}

type HostedPage struct {
	Events  []HostedEvent `json:"events"`
	HasMore bool          `json:"has_more"`
}

type Repository interface {
	Create(ctx context.Context, e *Event) error
	FindByID(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*Event, error)
	Update(ctx context.Context, e *Event) error
	Delete(ctx context.Context, id uuid.UUID) error
}

var ErrPublicationConflict = errors.New("This publication key was already used for a different event draft.")
var ErrPublicationUnavailable = errors.New("Publication could not be confirmed. Retry the same draft.")
var ErrPublicationDeleted = errors.New("The event created by this publication was deleted.")

type Publication struct {
	OrganizerID uuid.UUID
	Key         string
	Fingerprint [32]byte
}

// BuildDraft is evaluated only for a new publication, after claiming its key.
type BuildDraft func() (*Event, error)

type PublicationRepository interface {
	Repository
	CreateOnce(context.Context, Publication, BuildDraft) (*Event, error)
}
