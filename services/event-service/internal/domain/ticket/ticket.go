package ticket

import (
	"time"

	"github.com/google/uuid"
)

type TicketStatus string

const (
	StatusPending   TicketStatus = "PENDING"
	StatusPaid      TicketStatus = "PAID"
	StatusCancelled TicketStatus = "CANCELLED"
	StatusRefunded  TicketStatus = "REFUNDED"
)

type Ticket struct {
	ID              uuid.UUID    `json:"id"`
	EventID         uuid.UUID    `json:"event_id"`
	UserID          uuid.UUID    `json:"user_id"`
	PurchaseDate    time.Time    `json:"purchase_date"`
	PaymentIntentID *string      `json:"payment_intent_id,omitempty"`
	Status          TicketStatus `json:"status"`
	QRCodeHash      string       `json:"qr_code_hash"`
	PricePaid       float64      `json:"price_paid"`
	CreatedAt       time.Time    `json:"created_at"`
	UpdatedAt       time.Time    `json:"updated_at"`
}

type Repository interface {
	Create(ticket *Ticket) error
	GetByUserID(userID uuid.UUID) ([]*Ticket, error)
	GetByID(id uuid.UUID) (*Ticket, error)
	UpdateStatus(id uuid.UUID, status TicketStatus) error
}
