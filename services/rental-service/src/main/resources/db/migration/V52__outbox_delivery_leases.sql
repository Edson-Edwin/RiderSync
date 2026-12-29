ALTER TABLE rental_schema.outbox_events
    ADD COLUMN lease_id uuid,
    ADD COLUMN lease_until timestamptz;
