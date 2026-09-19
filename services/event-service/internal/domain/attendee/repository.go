package attendee

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type Repository interface {
	RSVPTx(ctx context.Context, eventID, userID uuid.UUID) (Status, error)
	CancelRSVPTx(ctx context.Context, eventID, userID uuid.UUID) error
}

type TxRunner interface {
	RunInTx(ctx context.Context, fn func(pgx.Tx) error) error
}
