-- Hold the same row locks that fence incoming messages before chat redacts a
-- deleted organizer's rooms. Ride-owned foreign keys subsequently cascade.
CREATE FUNCTION rides_schema.lock_erasure_rooms_v1(account uuid)
RETURNS SETOF uuid LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
    SELECT id FROM rides_schema.rides WHERE creator_id=account ORDER BY id FOR UPDATE
$$;

CREATE VIEW rides_schema.erasure_rooms_v1 AS
    SELECT id::text AS room_id FROM rides_schema.rides;

REVOKE ALL ON FUNCTION rides_schema.lock_erasure_rooms_v1(uuid) FROM PUBLIC;

-- V10 and V11 only installed these cascades when Auth already existed.
-- Presence of the Rides schema alone cannot establish safe shared erasure.
CREATE FUNCTION rides_schema.erasure_ready_v1()
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
    SELECT count(*) = 4 FROM pg_constraint
    WHERE contype='f' AND convalidated AND confdeltype='c' AND confrelid=to_regclass('auth_schema.users')
      AND (conrelid,conname) IN (
        ('rides_schema.rides'::regclass,'creator_account'),
        ('rides_schema.ride_participants'::regclass,'participant_account'),
        ('rides_schema.ride_location_snapshots'::regclass,'snapshot_account'),
        ('rides_schema.rider_statuses'::regclass,'rider_status_account')
      )
$$;
REVOKE ALL ON FUNCTION rides_schema.erasure_ready_v1() FROM PUBLIC;
