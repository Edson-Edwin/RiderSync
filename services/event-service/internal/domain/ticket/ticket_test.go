package ticket

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestTicketStatus(t *testing.T) {
	tests := []struct {
		name     string
		status   TicketStatus
		expected string
	}{
		{"Pending", StatusPending, "PENDING"},
		{"Paid", StatusPaid, "PAID"},
		{"Cancelled", StatusCancelled, "CANCELLED"},
		{"Refunded", StatusRefunded, "REFUNDED"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if string(tt.status) != tt.expected {
				t.Errorf("Expected %s, got %s", tt.expected, tt.status)
			}
		})
	}
}

func TestTicketCreation(t *testing.T) {
	id := uuid.New()
	eventID := uuid.New()
	userID := uuid.New()
	now := time.Now()
	paymentIntentID := "pi_123"

	ticket := Ticket{
		ID:              id,
		EventID:         eventID,
		UserID:          userID,
		PurchaseDate:    &now,
		PaymentIntentID: &paymentIntentID,
		Status:          StatusPaid,
		QRCodeHash:      "hash123",
		PricePaid:       50.0,
		CreatedAt:       now,
		UpdatedAt:       now,
	}

	if ticket.ID != id {
		t.Errorf("Expected ID %v, got %v", id, ticket.ID)
	}
	if ticket.EventID != eventID {
		t.Errorf("Expected EventID %v, got %v", eventID, ticket.EventID)
	}
	if ticket.UserID != userID {
		t.Errorf("Expected UserID %v, got %v", userID, ticket.UserID)
	}
	if ticket.PurchaseDate == nil || !ticket.PurchaseDate.Equal(now) {
		t.Errorf("Expected PurchaseDate %v, got %v", now, ticket.PurchaseDate)
	}
	if *ticket.PaymentIntentID != paymentIntentID {
		t.Errorf("Expected PaymentIntentID %v, got %v", paymentIntentID, *ticket.PaymentIntentID)
	}
	if ticket.Status != StatusPaid {
		t.Errorf("Expected Status %v, got %v", StatusPaid, ticket.Status)
	}
	if ticket.QRCodeHash != "hash123" {
		t.Errorf("Expected QRCodeHash %v, got %v", "hash123", ticket.QRCodeHash)
	}
	if ticket.PricePaid != 50.0 {
		t.Errorf("Expected PricePaid %v, got %v", 50.0, ticket.PricePaid)
	}
	if ticket.CreatedAt != now {
		t.Errorf("Expected CreatedAt %v, got %v", now, ticket.CreatedAt)
	}
	if ticket.UpdatedAt != now {
		t.Errorf("Expected UpdatedAt %v, got %v", now, ticket.UpdatedAt)
	}
}

type MockRepository struct {
	tickets map[uuid.UUID]*Ticket
}

func NewMockRepository() *MockRepository {
	return &MockRepository{
		tickets: make(map[uuid.UUID]*Ticket),
	}
}

func (m *MockRepository) Create(ticket *Ticket) error {
	m.tickets[ticket.ID] = ticket
	return nil
}

func (m *MockRepository) GetByUserID(userID uuid.UUID) ([]*Ticket, error) {
	var results []*Ticket
	for _, ticket := range m.tickets {
		if ticket.UserID == userID {
			results = append(results, ticket)
		}
	}
	return results, nil
}

func (m *MockRepository) GetByID(id uuid.UUID) (*Ticket, error) {
	if ticket, ok := m.tickets[id]; ok {
		return ticket, nil
	}
	return nil, nil // Or return a specific error
}

func (m *MockRepository) UpdateStatus(id uuid.UUID, status TicketStatus) error {
	if ticket, ok := m.tickets[id]; ok {
		ticket.Status = status
	}
	return nil
}

func TestMockRepository(t *testing.T) {
	repo := NewMockRepository()
	
	userID := uuid.New()
	ticketID := uuid.New()
	
	ticket := &Ticket{
		ID:     ticketID,
		UserID: userID,
		Status: StatusPending,
	}
	
	// Test Create
	err := repo.Create(ticket)
	if err != nil {
		t.Fatalf("Create() returned error: %v", err)
	}
	
	// Test GetByID
	found, err := repo.GetByID(ticketID)
	if err != nil {
		t.Fatalf("GetByID() returned error: %v", err)
	}
	if found == nil || found.ID != ticketID {
		t.Errorf("Expected to find ticket with ID %v", ticketID)
	}
	
	// Test GetByUserID
	userTickets, err := repo.GetByUserID(userID)
	if err != nil {
		t.Fatalf("GetByUserID() returned error: %v", err)
	}
	if len(userTickets) != 1 || userTickets[0].ID != ticketID {
		t.Errorf("Expected to find 1 ticket for user %v", userID)
	}
	
	// Test UpdateStatus
	err = repo.UpdateStatus(ticketID, StatusPaid)
	if err != nil {
		t.Fatalf("UpdateStatus() returned error: %v", err)
	}
	
	updated, _ := repo.GetByID(ticketID)
	if updated.Status != StatusPaid {
		t.Errorf("Expected status %v, got %v", StatusPaid, updated.Status)
	}
}
