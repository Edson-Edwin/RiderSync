ALTER TABLE rides_schema.ride_location_snapshots
    ADD COLUMN observed_at TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE rides_schema.ride_location_snapshots
SET observed_at = COALESCE(updated_at, created_at, now());
