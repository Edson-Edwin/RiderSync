package ticket

import (
	"context"
	"errors"

	"github.com/google/uuid"
	domainEvent "github.com/ridersync/event-service/internal/domain/event"
	"github.com/ridersync/event-service/internal/domain/ticket"
)

var ErrPaymentsUnavailable = errors.New("paid checkout is not available yet")

type TicketService interface {
	Checkout(ctx context.Context, userID uuid.UUID, eventID uuid.UUID) (*ticket.Ticket, error)
	GetMyTickets(ctx context.Context, userID uuid.UUID) ([]*ticket.Ticket, error)
}

type ticketService struct {
	ticketRepo ticket.Repository
	eventRepo  domainEvent.Repository
}

func NewTicketService(ticketRepo ticket.Repository, eventRepo domainEvent.Repository) TicketService {
	return &ticketService{
		ticketRepo: ticketRepo,
		eventRepo:  eventRepo,
	}
}

func (s *ticketService) Checkout(ctx context.Context, userID uuid.UUID, eventID uuid.UUID) (*ticket.Ticket, error) {
	// 1. Get Event
	event, err := s.eventRepo.FindByID(ctx, eventID, userID)
	if err != nil {
		return nil, err
	}

	if !event.IsPaid {
		return nil, errors.New("event is not a paid event")
	}

	// Admission cannot be sold until a verified payment and capacity transaction exists.
	return nil, ErrPaymentsUnavailable
}

func (s *ticketService) GetMyTickets(ctx context.Context, userID uuid.UUID) ([]*ticket.Ticket, error) {
	return s.ticketRepo.GetByUserID(userID)
}
