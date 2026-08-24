package event

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	domain "github.com/ridersync/event-service/internal/domain/event"
)

type mockEventRepo struct {
	domain.PublicationRepository
	CreateFunc   func(ctx context.Context, e *domain.Event) error
	FindByIDFunc func(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*domain.Event, error)
	UpdateFunc   func(ctx context.Context, e *domain.Event) error
	DeleteFunc   func(ctx context.Context, id uuid.UUID) error
}

func (m *mockEventRepo) Create(ctx context.Context, e *domain.Event) error {
	if m.CreateFunc != nil {
		return m.CreateFunc(ctx, e)
	}
	return nil
}

func (m *mockEventRepo) FindByID(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*domain.Event, error) {
	if m.FindByIDFunc != nil {
		return m.FindByIDFunc(ctx, id, userID)
	}
	return nil, nil
}

func (m *mockEventRepo) Update(ctx context.Context, e *domain.Event) error {
	if m.UpdateFunc != nil {
		return m.UpdateFunc(ctx, e)
	}
	return nil
}

func (m *mockEventRepo) Delete(ctx context.Context, id uuid.UUID) error {
	if m.DeleteFunc != nil {
		return m.DeleteFunc(ctx, id)
	}
	return nil
}

func getValidEvent() *domain.Event {
	return &domain.Event{
		Title: "Club meetup", Description: "Breakfast with the club.",
		Location: domain.Location{LocationName: "Club cafe"},
		Status:   domain.StatusPublished, StartAt: time.Now().Add(time.Hour),
	}
}

func TestEventService_CreateEvent(t *testing.T) {
	ctx := context.Background()
	saved := false
	service := NewEventService(&mockEventRepo{CreateFunc: func(context.Context, *domain.Event) error {
		saved = true
		return nil
	}})
	event := getValidEvent()
	if _, err := service.Publish(ctx, domain.Publication{}, func() (*domain.Event, error) { return event, nil }); err != nil || !saved {
		t.Fatalf("expected future event to be saved: %v", err)
	}
	saved = false
	event.StartAt = time.Now().Add(-time.Hour)
	if _, err := service.Publish(ctx, domain.Publication{}, func() (*domain.Event, error) { return event, nil }); err == nil || saved {
		t.Fatalf("accepted past start: %v", err)
	}
}

func TestEventService_GetEvent(t *testing.T) {
	ctx := context.Background()
	eID := uuid.New()
	uID := uuid.New()

	repo := &mockEventRepo{
		FindByIDFunc: func(ctx context.Context, id, userID uuid.UUID) (*domain.Event, error) {
			return &domain.Event{ID: id}, nil
		},
	}
	svc := NewEventService(repo)

	ev, err := svc.GetEvent(ctx, eID, uID)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ev.ID != eID {
		t.Errorf("expected %v, got %v", eID, ev.ID)
	}
}

func TestEventService_UpdateEvent(t *testing.T) {
	ctx := context.Background()
	saved := false
	service := NewEventService(&mockEventRepo{UpdateFunc: func(context.Context, *domain.Event) error {
		saved = true
		return nil
	}})
	original := getValidEvent()
	updated := *original
	updated.StartAt = original.StartAt.Add(time.Hour)
	if err := service.UpdateEvent(ctx, original, &updated); err != nil || !saved {
		t.Fatalf("expected future reschedule to be saved: %v", err)
	}
	saved = false
	updated.StartAt = time.Now().Add(-time.Hour)
	if err := service.UpdateEvent(ctx, original, &updated); err == nil || saved {
		t.Fatalf("accepted past reschedule: %v", err)
	}
}

func TestEventService_DeleteEvent(t *testing.T) {
	ctx := context.Background()
	repo := &mockEventRepo{
		DeleteFunc: func(ctx context.Context, id uuid.UUID) error {
			return nil
		},
	}
	svc := NewEventService(repo)

	err := svc.DeleteEvent(ctx, uuid.New())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}
