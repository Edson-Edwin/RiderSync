package attendee

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/attendee"
)

type mockAttendeeRepo struct {
	RSVPTxFunc       func(ctx context.Context, eventID, userID uuid.UUID) (attendee.Status, error)
	CancelRSVPTxFunc func(ctx context.Context, eventID, userID uuid.UUID) error
}

func (m *mockAttendeeRepo) RSVPTx(ctx context.Context, eventID, userID uuid.UUID) (attendee.Status, error) {
	if m.RSVPTxFunc != nil {
		return m.RSVPTxFunc(ctx, eventID, userID)
	}
	return attendee.Status(""), nil
}

func (m *mockAttendeeRepo) CancelRSVPTx(ctx context.Context, eventID, userID uuid.UUID) error {
	if m.CancelRSVPTxFunc != nil {
		return m.CancelRSVPTxFunc(ctx, eventID, userID)
	}
	return nil
}

func TestRSVPService_RSVP(t *testing.T) {
	ctx := context.Background()
	eventID := uuid.New()
	userID := uuid.New()

	tests := []struct {
		name    string
		mock    *mockAttendeeRepo
		wantErr bool
	}{
		{
			name: "success",
			mock: &mockAttendeeRepo{
				RSVPTxFunc: func(ctx context.Context, eID, uID uuid.UUID) (attendee.Status, error) {
					return attendee.Status("ATTENDING"), nil
				},
			},
			wantErr: false,
		},
		{
			name: "error",
			mock: &mockAttendeeRepo{
				RSVPTxFunc: func(ctx context.Context, eID, uID uuid.UUID) (attendee.Status, error) {
					return attendee.Status(""), errors.New("repo error")
				},
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := NewRSVPService(tt.mock)
			_, err := svc.RSVP(ctx, eventID, userID)
			if (err != nil) != tt.wantErr {
				t.Errorf("expected error %v, got %v", tt.wantErr, err)
			}
		})
	}
}

func TestRSVPService_CancelRSVP(t *testing.T) {
	ctx := context.Background()
	eventID := uuid.New()
	userID := uuid.New()

	tests := []struct {
		name    string
		mock    *mockAttendeeRepo
		wantErr bool
	}{
		{
			name: "success",
			mock: &mockAttendeeRepo{
				CancelRSVPTxFunc: func(ctx context.Context, eID, uID uuid.UUID) error {
					return nil
				},
			},
			wantErr: false,
		},
		{
			name: "error",
			mock: &mockAttendeeRepo{
				CancelRSVPTxFunc: func(ctx context.Context, eID, uID uuid.UUID) error {
					return errors.New("repo error")
				},
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			svc := NewRSVPService(tt.mock)
			err := svc.CancelRSVP(ctx, eventID, userID)
			if (err != nil) != tt.wantErr {
				t.Errorf("expected error %v, got %v", tt.wantErr, err)
			}
		})
	}
}
