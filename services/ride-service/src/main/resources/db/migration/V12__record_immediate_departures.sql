-- An undated ride created before this release had no announced departure.
ALTER TABLE rides_schema.rides
    ADD COLUMN immediate_departure boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT immediate_ride_has_no_schedule CHECK (NOT immediate_departure OR scheduled_at IS NULL);
