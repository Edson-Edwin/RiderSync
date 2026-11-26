-- A deleted ride leaves a tombstone so a late retry cannot create a new ride.
CREATE TABLE rides_schema.ride_publication_receipts (
    intent_hash bytea PRIMARY KEY,
    payload_hash bytea NOT NULL,
    ride_id uuid REFERENCES rides_schema.rides(id) ON DELETE SET NULL
);

CREATE INDEX ride_publication_receipts_ride_idx
    ON rides_schema.ride_publication_receipts(ride_id) WHERE ride_id IS NOT NULL;
