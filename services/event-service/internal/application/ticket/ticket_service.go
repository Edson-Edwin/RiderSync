package ticket

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/ticket"
	domainEvent "github.com/ridersync/event-service/internal/domain/event"
)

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
	
	if event.Capacity != nil && event.AttendeeCount >= *event.Capacity {
		return nil, errors.New("event is sold out")
	}

	// 2. Create Ticket (Pending)
	t := &ticket.Ticket{
		ID:           uuid.New(),
		EventID:      eventID,
		UserID:       userID,
		PurchaseDate: time.Now(),
		Status:       ticket.StatusPending,
		QRCodeHash:   uuid.New().String(), // Generate a unique QR code hash
		PricePaid:    event.TicketPrice,
	}

	// TODO: Integrate Stripe or Payment Provider to create PaymentIntent here
	// and update the t.PaymentIntentID

	if err := s.ticketRepo.Create(t); err != nil {
		return nil, err
	}

	return t, nil
}

func (s *ticketService) GetMyTickets(ctx context.Context, userID uuid.UUID) ([]*ticket.Ticket, error) {
	return s.ticketRepo.GetByUserID(userID)
}
