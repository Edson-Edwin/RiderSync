package ticket

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	domainEvent "github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/domain/ticket"
)

type mockTicketRepo struct {
	CreateFunc       func(t *ticket.Ticket) error
	GetByUserIDFunc  func(userID uuid.UUID) ([]*ticket.Ticket, error)
	GetByIDFunc      func(id uuid.UUID) (*ticket.Ticket, error)
	UpdateStatusFunc func(id uuid.UUID, status ticket.TicketStatus) error
}

func (m *mockTicketRepo) Create(t *ticket.Ticket) error {
	if m.CreateFunc != nil {
		return m.CreateFunc(t)
	}
	return nil
}

func (m *mockTicketRepo) GetByUserID(ctx context.Context, userID uuid.UUID, limit int, after *uuid.UUID) ([]*ticket.Ticket, error) {
	if m.GetByUserIDFunc != nil {
		return m.GetByUserIDFunc(userID)
	}
	return nil, nil
}

func (m *mockTicketRepo) GetByID(id uuid.UUID) (*ticket.Ticket, error) {
	if m.GetByIDFunc != nil {
		return m.GetByIDFunc(id)
	}
	return nil, nil
}

func (m *mockTicketRepo) UpdateStatus(id uuid.UUID, status ticket.TicketStatus) error {
	if m.UpdateStatusFunc != nil {
		return m.UpdateStatusFunc(id, status)
	}
	return nil
}

type mockEventRepo struct {
	FindByIDFunc func(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*domainEvent.Event, error)
	// mock other methods as nil
}

func (m *mockEventRepo) Create(ctx context.Context, e *domainEvent.Event) error { return nil }
func (m *mockEventRepo) Update(ctx context.Context, e *domainEvent.Event) error { return nil }
func (m *mockEventRepo) Delete(ctx context.Context, id uuid.UUID) error         { return nil }

func (m *mockEventRepo) FindByID(ctx context.Context, id uuid.UUID, userID uuid.UUID) (*domainEvent.Event, error) {
	if m.FindByIDFunc != nil {
		return m.FindByIDFunc(ctx, id, userID)
	}
	return nil, nil
}

func TestTicketService_Checkout(t *testing.T) {
	ctx := context.Background()
	uID := uuid.New()
	eID := uuid.New()
	cap := 100

	tests := []struct {
		name      string
		eventMock *mockEventRepo
		tickMock  *mockTicketRepo
		wantErr   bool
	}{
		{
			name: "paid checkout remains disabled until payment is implemented",
			eventMock: &mockEventRepo{
				FindByIDFunc: func(ctx context.Context, id, userID uuid.UUID) (*domainEvent.Event, error) {
					return &domainEvent.Event{
						ID:       id,
						IsPaid:   true,
						Capacity: &cap,
					}, nil
				},
			},
			tickMock: &mockTicketRepo{
				CreateFunc: func(ti *ticket.Ticket) error {
					t.Fatal("unpaid checkout must not create a ticket")
					return nil
				},
			},
			wantErr: true,
		},
		{
			name: "not paid event",
			eventMock: &mockEventRepo{
				FindByIDFunc: func(ctx context.Context, id, userID uuid.UUID) (*domainEvent.Event, error) {
					return &domainEvent.Event{
						ID:     id,
						IsPaid: false,
					}, nil
				},
			},
			tickMock: &mockTicketRepo{},
			wantErr:  true,
		},
		{
			name: "event not found",
			eventMock: &mockEventRepo{
				FindByIDFunc: func(ctx context.Context, id, userID uuid.UUID) (*domainEvent.Event, error) {
					return nil, errors.New("not found")
				},
			},
			tickMock: &mockTicketRepo{},
			wantErr:  true,
		},
		{
			name: "event sold out",
			eventMock: &mockEventRepo{
				FindByIDFunc: func(ctx context.Context, id, userID uuid.UUID) (*domainEvent.Event, error) {
					cap := 5
					return &domainEvent.Event{
						ID:            id,
						IsPaid:        true,
						Capacity:      &cap,
						AttendeeCount: 5,
					}, nil
				},
			},
			tickMock: &mockTicketRepo{},
			wantErr:  true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := NewTicketService(tt.tickMock, tt.eventMock)
			_, err := svc.Checkout(ctx, uID, eID)
			if (err != nil) != tt.wantErr {
				t.Errorf("expected error %v, got %v", tt.wantErr, err)
			}
		})
	}
}

func TestTicketService_GetMyTickets(t *testing.T) {
	ctx := context.Background()
	uID := uuid.New()

	tickMock := &mockTicketRepo{
		GetByUserIDFunc: func(userID uuid.UUID) ([]*ticket.Ticket, error) {
			return []*ticket.Ticket{{ID: uuid.New()}}, nil
		},
	}
	svc := NewTicketService(tickMock, &mockEventRepo{})

	tickets, err := svc.GetMyTickets(ctx, uID, 50, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(tickets) != 1 {
		t.Errorf("expected 1 ticket, got %d", len(tickets))
	}
}
