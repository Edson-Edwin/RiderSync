ALTER TABLE event_outbox ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT '-infinity',
    ADD COLUMN claim_id uuid, ADD COLUMN failed_at timestamptz;
ALTER TABLE operational_outbox ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT '-infinity',
    ADD COLUMN claim_id uuid, ADD COLUMN failed_at timestamptz, ADD COLUMN retry_count integer NOT NULL DEFAULT 0;
CREATE INDEX event_outbox_aggregate_queue ON event_outbox(aggregate_id,created_at,id) WHERE published_at IS NULL;
CREATE INDEX operational_outbox_recipient_queue ON operational_outbox(recipient_id,created_at,id);
