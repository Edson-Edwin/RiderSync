package event

import (
	"context"
	"time"

	"github.com/google/uuid"
	domain "github.com/ridersync/event-service/internal/domain/event"
)

type EventService interface {
	Publish(ctx context.Context, publication domain.Publication, draft domain.BuildDraft) (*domain.Event, error)
	GetEvent(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*domain.Event, error)
	UpdateEvent(ctx context.Context, previous, e *domain.Event) error
	DeleteEvent(ctx context.Context, id uuid.UUID) error
}

type eventService struct {
	repo domain.PublicationRepository
}

func NewEventService(repo domain.PublicationRepository) EventService {
	return &eventService{repo: repo}
}

func (s *eventService) Publish(ctx context.Context, publication domain.Publication, draft domain.BuildDraft) (*domain.Event, error) {
	prepare := func() (*domain.Event, error) {
		e, err := draft()
		if err != nil {
			return nil, err
		}
		e.CreatorID = publication.OrganizerID
		if err := preparePublication(e); err != nil {
			return nil, err
		}
		return e, nil
	}
	if publication.Key != "" {
		return s.repo.CreateOnce(ctx, publication, prepare)
	}
	e, err := prepare()
	if err != nil {
		return nil, err
	}
	return e, s.repo.Create(ctx, e)
}

func preparePublication(e *domain.Event) error {
	e.ID = uuid.New()
	if e.Status == "" {
		e.Status = domain.StatusPublished
	}
	if e.Visibility == "" {
		e.Visibility = domain.VisibilityPublic
	}
	if e.Version == 0 {
		e.Version = 1
	}
	if e.EventType == "" {
		e.EventType = "OTHERS"
	}

	if err := e.Validate(); err != nil {
		return err
	}

	now := time.Now()
	if !e.StartAt.After(now) {
		return &domain.FieldError{Field: "start_at", Message: "Start must be in the future."}
	}

	return nil
}

func (s *eventService) GetEvent(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*domain.Event, error) {
	return s.repo.FindByID(ctx, id, userID)
}

func (s *eventService) UpdateEvent(ctx context.Context, previous, e *domain.Event) error {
	if err := e.Validate(); err != nil {
		return err
	}
	if err := e.ValidateReschedule(previous, time.Now()); err != nil {
		return err
	}
	return s.repo.Update(ctx, e)
}

func (s *eventService) DeleteEvent(ctx context.Context, id uuid.UUID) error {
	return s.repo.Delete(ctx, id)
}
