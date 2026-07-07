-- Personal references, revision tombstones and opaque change-detection digests.
-- Live source permissions, schedules, venues and status belong to their respective services.
CREATE TABLE rides_schema.event_trip_plans (
    user_id uuid NOT NULL, event_id uuid NOT NULL, revision bigint NOT NULL CHECK(revision>0),
    saved boolean NOT NULL, ride_id uuid, booking_id uuid,
    event_fingerprint bytea CHECK(octet_length(event_fingerprint)=32),
    ride_fingerprint bytea CHECK(octet_length(ride_fingerprint)=32),
    rental_fingerprint bytea CHECK(octet_length(rental_fingerprint)=32),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(user_id,event_id),
    CHECK(saved OR (ride_id IS NULL AND booking_id IS NULL AND event_fingerprint IS NULL)),
    CHECK(ride_id IS NOT NULL OR ride_fingerprint IS NULL),
    CHECK(booking_id IS NOT NULL OR rental_fingerprint IS NULL)
);
CREATE INDEX event_trip_directory ON rides_schema.event_trip_plans(user_id,updated_at DESC,event_id) WHERE saved;
DO $$ BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.event_trip_plans ADD FOREIGN KEY(user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
    END IF;
END $$;
