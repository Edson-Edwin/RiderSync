-- Hosted auth and rides use the same PostgreSQL database in separate schemas.
-- Cascade in that shared database so membership removal cannot lag behind Kafka.
-- Standalone ride databases have no auth table and retain their isolated setup.
ALTER TABLE rides_schema.rides ALTER COLUMN creator_id DROP NOT NULL;

CREATE FUNCTION rides_schema.cancel_ride_without_creator() RETURNS trigger AS $$
BEGIN
    IF OLD.creator_id IS NOT NULL AND NEW.creator_id IS NULL THEN
        IF NEW.status NOT IN ('COMPLETED', 'CANCELLED') THEN
            NEW.status := 'CANCELLED';
        END IF;
        NEW.updated_at := now();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER cancel_ride_without_creator BEFORE UPDATE OF creator_id ON rides_schema.rides
    FOR EACH ROW EXECUTE FUNCTION rides_schema.cancel_ride_without_creator();

CREATE INDEX IF NOT EXISTS idx_location_snapshot_user ON rides_schema.ride_location_snapshots(user_id);
CREATE INDEX IF NOT EXISTS idx_rider_status_user ON rides_schema.rider_statuses(user_id);

DO $$
BEGIN
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        -- Repair memberships left by account deletions before this release.
        DELETE FROM rides_schema.ride_participants p WHERE NOT EXISTS
            (SELECT 1 FROM auth_schema.users u WHERE u.id=p.user_id);
        DELETE FROM rides_schema.ride_location_snapshots p WHERE NOT EXISTS
            (SELECT 1 FROM auth_schema.users u WHERE u.id=p.user_id);
        DELETE FROM rides_schema.rider_statuses p WHERE NOT EXISTS
            (SELECT 1 FROM auth_schema.users u WHERE u.id=p.user_id);
        UPDATE rides_schema.rides r SET creator_id=NULL WHERE creator_id IS NOT NULL AND NOT EXISTS
            (SELECT 1 FROM auth_schema.users u WHERE u.id=r.creator_id);

        ALTER TABLE rides_schema.ride_participants ADD CONSTRAINT participant_account
            FOREIGN KEY(user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
        ALTER TABLE rides_schema.ride_location_snapshots ADD CONSTRAINT snapshot_account
            FOREIGN KEY(user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
        ALTER TABLE rides_schema.rider_statuses ADD CONSTRAINT rider_status_account
            FOREIGN KEY(user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
        ALTER TABLE rides_schema.rides ADD CONSTRAINT creator_account
            FOREIGN KEY(creator_id) REFERENCES auth_schema.users(id) ON DELETE SET NULL;
    END IF;
END;
$$;
