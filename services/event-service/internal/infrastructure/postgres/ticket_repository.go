package postgres

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/event-service/internal/domain/ticket"
)

type ticketRepository struct {
	db *pgxpool.Pool
}

func NewTicketRepository(db *pgxpool.Pool) ticket.Repository {
	return &ticketRepository{db: db}
}

func (r *ticketRepository) Create(t *ticket.Ticket) error {
	query := `
		INSERT INTO event_tickets (
			id, event_id, user_id, purchase_date, payment_intent_id, status, qr_code_hash, price_paid,currency
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9
		) RETURNING created_at, updated_at
	`
	err := r.db.QueryRow(context.Background(), query,
		t.ID, t.EventID, t.UserID, t.PurchaseDate, t.PaymentIntentID, t.Status, t.QRCodeHash, t.PricePaid, t.Currency,
	).Scan(&t.CreatedAt, &t.UpdatedAt)
	return err
}

func (r *ticketRepository) GetByUserID(ctx context.Context, userID uuid.UUID, limit int, after *uuid.UUID) ([]*ticket.Ticket, error) {
	query := `
		SELECT id, event_id, user_id, purchase_date, payment_intent_id, status, qr_code_hash, price_paid,currency,CASE WHEN currency='INR' THEN (price_paid*100)::bigint END, created_at, updated_at
		FROM event_tickets WHERE user_id = $1
        AND ($2::uuid IS NULL OR (COALESCE(purchase_date,'-infinity'),id)<(SELECT COALESCE(purchase_date,'-infinity'),id FROM event_tickets WHERE id=$2 AND user_id=$1))
        ORDER BY COALESCE(purchase_date,'-infinity') DESC,id DESC LIMIT $3
	`
	rows, err := r.db.Query(ctx, query, userID, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	tickets := make([]*ticket.Ticket, 0)
	for rows.Next() {
		var t ticket.Ticket
		if err := rows.Scan(
			&t.ID, &t.EventID, &t.UserID, &t.PurchaseDate, &t.PaymentIntentID, &t.Status, &t.QRCodeHash, &t.PricePaid, &t.Currency, &t.PricePaidMinor, &t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			return nil, err
		}
		tickets = append(tickets, &t)
	}
	return tickets, rows.Err()
}

func (r *ticketRepository) GetByID(id uuid.UUID) (*ticket.Ticket, error) {
	query := `
		SELECT id, event_id, user_id, purchase_date, payment_intent_id, status, qr_code_hash, price_paid,currency,CASE WHEN currency='INR' THEN (price_paid*100)::bigint END, created_at, updated_at
		FROM event_tickets WHERE id = $1
	`
	var t ticket.Ticket
	err := r.db.QueryRow(context.Background(), query, id).Scan(
		&t.ID, &t.EventID, &t.UserID, &t.PurchaseDate, &t.PaymentIntentID, &t.Status, &t.QRCodeHash, &t.PricePaid, &t.Currency, &t.PricePaidMinor, &t.CreatedAt, &t.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (r *ticketRepository) UpdateStatus(id uuid.UUID, status ticket.TicketStatus) error {
	query := `UPDATE event_tickets SET status = $1, updated_at = NOW() WHERE id = $2`
	_, err := r.db.Exec(context.Background(), query, status, id)
	return err
}
