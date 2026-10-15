CREATE TABLE rides_schema.ride_outbox (
    id uuid PRIMARY KEY,
    aggregate_key varchar(36) NOT NULL,
    payload text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    available_at timestamptz NOT NULL DEFAULT now(),
    lease_id uuid,
    lease_until timestamptz,
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX ride_outbox_ready ON rides_schema.ride_outbox (available_at, created_at);
