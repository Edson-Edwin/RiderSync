package event

import (
	"context"
	"time"

	"github.com/google/uuid"
	domain "github.com/ridersync/event-service/internal/domain/event"
)

type EventService interface {
	CreateEvent(ctx context.Context, e *domain.Event) error
	GetEvent(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*domain.Event, error)
	UpdateEvent(ctx context.Context, previous, e *domain.Event) error
	DeleteEvent(ctx context.Context, id uuid.UUID) error
}

type eventService struct {
	repo domain.Repository
}

func NewEventService(repo domain.Repository) EventService {
	return &eventService{repo: repo}
}

func (s *eventService) CreateEvent(ctx context.Context, e *domain.Event) error {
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
		return &domain.ScheduleError{Field: "start_at", Message: "Start must be in the future."}
	}

	return s.repo.Create(ctx, e)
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
