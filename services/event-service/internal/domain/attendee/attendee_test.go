package attendee

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestAttendeeStatus(t *testing.T) {
	if StatusGoing != "GOING" {
		t.Errorf("Expected GOING, got %s", StatusGoing)
	}
	if StatusWaitlisted != "WAITLISTED" {
		t.Errorf("Expected WAITLISTED, got %s", StatusWaitlisted)
	}
	if StatusCancelled != "CANCELLED" {
		t.Errorf("Expected CANCELLED, got %s", StatusCancelled)
	}
}

func TestAttendeeCreation(t *testing.T) {
	eventID := uuid.New()
	userID := uuid.New()
	now := time.Now()

	attendee := Attendee{
		EventID:   eventID,
		UserID:    userID,
		Status:    StatusGoing,
		CreatedAt: now,
		UpdatedAt: now,
	}

	if attendee.EventID != eventID {
		t.Errorf("Expected eventID %v, got %v", eventID, attendee.EventID)
	}
	if attendee.UserID != userID {
		t.Errorf("Expected userID %v, got %v", userID, attendee.UserID)
	}
	if attendee.Status != StatusGoing {
		t.Errorf("Expected status GOING, got %v", attendee.Status)
	}
	if attendee.CreatedAt != now {
		t.Errorf("Expected createdAt %v, got %v", now, attendee.CreatedAt)
	}
	if attendee.UpdatedAt != now {
		t.Errorf("Expected updatedAt %v, got %v", now, attendee.UpdatedAt)
	}
}

type MockRepository struct {
	RSVPed   bool
	Canceled bool
}

func (m *MockRepository) RSVPTx(ctx context.Context, eventID, userID uuid.UUID) (Status, error) {
	m.RSVPed = true
	return StatusGoing, nil
}

func (m *MockRepository) CancelRSVPTx(ctx context.Context, eventID, userID uuid.UUID) error {
	m.Canceled = true
	return nil
}

func TestMockRepository(t *testing.T) {
	repo := &MockRepository{}
	ctx := context.Background()
	eventID := uuid.New()
	userID := uuid.New()

	status, err := repo.RSVPTx(ctx, eventID, userID)
	if err != nil {
		t.Fatalf("Expected no error, got %v", err)
	}
	if status != StatusGoing {
		t.Errorf("Expected status GOING, got %v", status)
	}
	if !repo.RSVPed {
		t.Errorf("Expected RSVPed to be true")
	}

	err = repo.CancelRSVPTx(ctx, eventID, userID)
	if err != nil {
		t.Fatalf("Expected no error, got %v", err)
	}
	if !repo.Canceled {
		t.Errorf("Expected Canceled to be true")
	}
}

type MockTxRunner struct {
	Ran bool
}

func (m *MockTxRunner) RunInTx(ctx context.Context, fn func(pgx.Tx) error) error {
	m.Ran = true
	return fn(nil)
}

func TestMockTxRunner(t *testing.T) {
	runner := &MockTxRunner{}
	err := runner.RunInTx(context.Background(), func(tx pgx.Tx) error {
		return nil
	})
	
	if err != nil {
		t.Fatalf("Expected no error, got %v", err)
	}
	
	if !runner.Ran {
		t.Errorf("Expected Ran to be true")
	}
}
