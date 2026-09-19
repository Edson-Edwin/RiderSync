package event

import (
	"context"
	
	"github.com/google/uuid"
	domain "github.com/ridersync/event-service/internal/domain/event"
)

type EventService interface {
	CreateEvent(ctx context.Context, e *domain.Event) error
	GetEvent(ctx context.Context, id uuid.UUID) (*domain.Event, error)
}

type eventService struct {
	repo domain.Repository
}

func NewEventService(repo domain.Repository) EventService {
	return &eventService{repo: repo}
}

func (s *eventService) CreateEvent(ctx context.Context, e *domain.Event) error {
	e.ID = uuid.New()
	e.Status = domain.StatusDraft
	if e.Version == 0 {
		e.Version = 1
	}
	
	if err := e.Validate(); err != nil {
		return err
	}
	
	return s.repo.Create(ctx, e)
}

func (s *eventService) GetEvent(ctx context.Context, id uuid.UUID) (*domain.Event, error) {
	return s.repo.FindByID(ctx, id)
}
