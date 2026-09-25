BEGIN;

ALTER TABLE events 
ADD COLUMN is_paid BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN ticket_price DECIMAL(10, 2) NOT NULL DEFAULT 0.00;

CREATE TABLE event_tickets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    purchase_date TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    payment_intent_id VARCHAR(255),
    status VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    qr_code_hash VARCHAR(255) UNIQUE NOT NULL,
    price_paid DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX idx_event_tickets_event_id ON event_tickets(event_id);
CREATE INDEX idx_event_tickets_user_id ON event_tickets(user_id);

COMMIT;
