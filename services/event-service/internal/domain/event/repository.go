package event

import (
	"context"
	"errors"

	"github.com/google/uuid"
)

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
