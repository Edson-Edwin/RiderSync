-- Listing aliases for the same physical motorcycle share one recurring schedule.
-- A null schedule retains the revision so a stale editor cannot restore old hours.
CREATE TABLE rental_schema.fleet_pickup_schedules (
    owner_user_id uuid NOT NULL,
    unit_key text NOT NULL,
    time_zone varchar(80),
    windows jsonb,
    revision bigint NOT NULL CHECK(revision > 0),
    PRIMARY KEY(owner_user_id, unit_key),
    CHECK ((time_zone IS NULL) = (windows IS NULL)),
    CHECK (windows IS NULL OR CASE WHEN jsonb_typeof(windows)='array'
        THEN jsonb_array_length(windows) BETWEEN 1 AND 28 ELSE false END)
);

CREATE FUNCTION rental_schema.in_pickup_window(moment timestamp, windows jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT EXISTS (
        SELECT FROM jsonb_array_elements(windows) AS w(value)
        WHERE value->>'day' = (ARRAY['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'])
                              [extract(isodow FROM moment)::integer]
          AND moment::time >= (value->>'open')::time AND moment::time < (value->>'close')::time
    );
$$;

CREATE FUNCTION rental_schema.pickup_schedule_problem(unit uuid, pickup timestamptz, dropoff timestamptz)
RETURNS text LANGUAGE sql STABLE PARALLEL SAFE AS $$
    SELECT CASE
        WHEN NOT rental_schema.in_pickup_window(pickup AT TIME ZONE s.time_zone,s.windows) THEN 'startTime'
        WHEN NOT rental_schema.in_pickup_window(dropoff AT TIME ZONE s.time_zone,s.windows) THEN 'endTime'
    END
    FROM rental_schema.rental_listings l JOIN rental_schema.fleet_pickup_schedules s
      ON s.owner_user_id=l.owner_user_id AND s.unit_key=rental_schema.fleet_unit_key(l.id,l.motorcycle_id)
    WHERE l.id=unit AND s.time_zone IS NOT NULL;
$$;

CREATE FUNCTION rental_schema.pickup_zone_offset(moment timestamptz, zone text) RETURNS integer
LANGUAGE sql STABLE PARALLEL SAFE AS $$
    SELECT extract(epoch FROM ((moment AT TIME ZONE zone) - (moment AT TIME ZONE 'UTC')))::integer;
$$;

ALTER TABLE rental_schema.bookings
    ADD COLUMN pickup_time_zone varchar(80),
    ADD COLUMN pickup_offset_seconds integer,
    ADD COLUMN return_offset_seconds integer;

-- Replace the existing fleet write guard in-place. Earlier API versions and
-- direct writes still enforce hours. Existing bookings keep agreed instants
-- and offsets when their status or the owner's current hours change.
CREATE OR REPLACE FUNCTION rental_schema.protect_booking_from_block() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE problem text; venue_zone text;
BEGIN
    IF NEW.status NOT IN ('PENDING','CONFIRMED','ACTIVE') THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND OLD.status IN ('PENDING','CONFIRMED','ACTIVE') AND
        OLD.listing_id=NEW.listing_id AND OLD.rental_period=NEW.rental_period THEN RETURN NEW; END IF;
    PERFORM rental_schema.lock_fleet_unit(NEW.listing_id);
    IF EXISTS(SELECT 1 FROM rental_schema.fleet_conflicts(NEW.listing_id,NEW.rental_period,NULL) c
              WHERE c.type='BLOCK' OR c.id<>NEW.id) THEN
        RAISE EXCEPTION 'Unit unavailable for requested interval' USING ERRCODE='23P01';
    END IF;
    problem := rental_schema.pickup_schedule_problem(NEW.listing_id,lower(NEW.rental_period),upper(NEW.rental_period));
    IF problem IS NOT NULL THEN
        RAISE EXCEPTION 'Time is outside the published handover hours'
            USING ERRCODE='23514', CONSTRAINT=CASE WHEN problem='startTime' THEN 'booking_pickup_hours' ELSE 'booking_return_hours' END;
    END IF;
    SELECT s.time_zone INTO venue_zone FROM rental_schema.rental_listings l JOIN rental_schema.fleet_pickup_schedules s
      ON s.owner_user_id=l.owner_user_id AND s.unit_key=rental_schema.fleet_unit_key(l.id,l.motorcycle_id) WHERE l.id=NEW.listing_id;
    NEW.pickup_time_zone := venue_zone;
    NEW.pickup_offset_seconds := rental_schema.pickup_zone_offset(lower(NEW.rental_period),venue_zone);
    NEW.return_offset_seconds := rental_schema.pickup_zone_offset(upper(NEW.rental_period),venue_zone);
    RETURN NEW;
END $$;
