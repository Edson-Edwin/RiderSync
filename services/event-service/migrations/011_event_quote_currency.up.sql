-- Legacy amounts do not identify a currency. An organizer can establish a new
-- INR quote explicitly; that never changes the currency of an earlier ticket.
ALTER TABLE events ADD COLUMN currency text
    CHECK (currency IS NULL OR (currency='INR' AND is_paid AND ticket_price>0));
ALTER TABLE event_tickets ADD COLUMN currency text
    CHECK (currency IS NULL OR (currency='INR' AND price_paid>=0));
