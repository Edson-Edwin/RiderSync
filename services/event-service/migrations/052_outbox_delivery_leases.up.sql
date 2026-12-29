ALTER TABLE event_outbox
    ADD COLUMN IF NOT EXISTS lease_id uuid,
    ADD COLUMN IF NOT EXISTS lease_until timestamptz;
