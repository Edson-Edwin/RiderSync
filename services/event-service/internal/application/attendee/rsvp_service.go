package attendee

import (
	"context"

	"github.com/google/uuid"
	"github.com/ridersync/event-service/internal/domain/attendee"
)

type RSVPService interface {
	RSVP(ctx context.Context, eventID, userID uuid.UUID) (attendee.Status, error)
	CancelRSVP(ctx context.Context, eventID, userID uuid.UUID) error
}

type rsvpService struct {
	repo attendee.Repository
}

func NewRSVPService(repo attendee.Repository) RSVPService {
	return &rsvpService{repo: repo}
}

func (s *rsvpService) RSVP(ctx context.Context, eventID, userID uuid.UUID) (attendee.Status, error) {
	return s.repo.RSVPTx(ctx, eventID, userID)
}

func (s *rsvpService) CancelRSVP(ctx context.Context, eventID, userID uuid.UUID) error {
	return s.repo.CancelRSVPTx(ctx, eventID, userID)
}
