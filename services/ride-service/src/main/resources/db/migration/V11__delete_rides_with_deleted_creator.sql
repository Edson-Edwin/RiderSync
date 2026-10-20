-- Account deletion also removes every ride created by that account.
-- Keep this separate from V10, which is already deployed in production.
DROP TRIGGER IF EXISTS cancel_ride_without_creator ON rides_schema.rides;
DROP FUNCTION IF EXISTS rides_schema.cancel_ride_without_creator();

DO $$
BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.rides DROP CONSTRAINT creator_account;
        ALTER TABLE rides_schema.rides ADD CONSTRAINT creator_account
            FOREIGN KEY(creator_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;

        -- V10 cleared the creator of rides whose accounts had already gone.
        -- Ride foreign keys cascade to waypoints, participants, locations and statuses.
        DELETE FROM rides_schema.rides WHERE creator_id IS NULL;
    END IF;
END;
$$;
