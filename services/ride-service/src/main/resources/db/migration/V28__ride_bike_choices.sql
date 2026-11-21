-- An enrollment token changes even when promotion reuses the same participant row.
ALTER TABLE rides_schema.ride_participants ADD COLUMN bike_choice_epoch uuid;
ALTER TABLE rides_schema.rides ADD COLUMN bike_choice_epoch uuid;

CREATE TABLE rides_schema.ride_bike_choices (
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    kind text NOT NULL CHECK(kind IN ('GARAGE','BORROWED','RENTED','NOT_DECIDED')),
    garage_bike_id uuid,
    make text,
    model text,
    share_with_ride boolean NOT NULL DEFAULT false,
    revision uuid NOT NULL DEFAULT gen_random_uuid(),
    previous_revision uuid NOT NULL,
    PRIMARY KEY(ride_id,user_id),
    CHECK((make IS NULL)=(model IS NULL)),
    CHECK(make IS NULL OR (length(btrim(make)) BETWEEN 1 AND 100 AND length(btrim(model)) BETWEEN 1 AND 100)),
    CHECK(CASE kind WHEN 'GARAGE' THEN garage_bike_id IS NOT NULL AND make IS NULL
                    WHEN 'NOT_DECIDED' THEN garage_bike_id IS NULL AND make IS NULL AND NOT share_with_ride
                    ELSE garage_bike_id IS NULL AND (NOT share_with_ride OR make IS NOT NULL) END)
);
CREATE INDEX ride_shared_bike_choices ON rides_schema.ride_bike_choices(ride_id,user_id) WHERE share_with_ride;

CREATE FUNCTION rides_schema.rotate_bike_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.bike_choice_epoch := gen_random_uuid();
    DELETE FROM rides_schema.ride_bike_choices WHERE ride_id=OLD.ride_id AND user_id=OLD.user_id;
    RETURN NEW;
END $$;
CREATE TRIGGER rotate_bike_enrollment BEFORE UPDATE OF status,user_id,ride_id ON rides_schema.ride_participants
FOR EACH ROW WHEN((NEW.status,NEW.user_id,NEW.ride_id) IS DISTINCT FROM (OLD.status,OLD.user_id,OLD.ride_id))
EXECUTE FUNCTION rides_schema.rotate_bike_enrollment();

CREATE FUNCTION rides_schema.remove_departed_bike_choice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM rides_schema.ride_bike_choices WHERE ride_id=OLD.ride_id AND user_id=OLD.user_id;
    RETURN NULL;
END $$;
CREATE TRIGGER remove_departed_bike_choice AFTER DELETE ON rides_schema.ride_participants
FOR EACH ROW EXECUTE FUNCTION rides_schema.remove_departed_bike_choice();

CREATE FUNCTION rides_schema.end_bike_sharing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status IN ('COMPLETED','CANCELLED') OR NEW.creator_id IS DISTINCT FROM OLD.creator_id THEN
        NEW.bike_choice_epoch := gen_random_uuid();
    END IF;
    IF NEW.status IN ('COMPLETED','CANCELLED') THEN
        DELETE FROM rides_schema.ride_bike_choices WHERE ride_id=NEW.id;
        UPDATE rides_schema.ride_participants SET bike_choice_epoch=gen_random_uuid() WHERE ride_id=NEW.id;
    ELSIF OLD.creator_id IS DISTINCT FROM NEW.creator_id THEN
        DELETE FROM rides_schema.ride_bike_choices c WHERE c.ride_id=NEW.id AND c.user_id=OLD.creator_id
          AND NOT EXISTS(SELECT FROM rides_schema.ride_participants p WHERE p.ride_id=c.ride_id AND p.user_id=c.user_id AND p.status='ACCEPTED');
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER end_bike_sharing BEFORE UPDATE OF status,creator_id ON rides_schema.rides
FOR EACH ROW WHEN((NEW.status,NEW.creator_id) IS DISTINCT FROM (OLD.status,OLD.creator_id))
EXECUTE FUNCTION rides_schema.end_bike_sharing();

-- On shared deployments a stale access token must not resurrect a suspended or deleted user's label.
CREATE FUNCTION rides_schema.bike_choice_account_active(rider uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE active boolean;
BEGIN
    IF to_regclass('auth_schema.users') IS NULL THEN RETURN true; END IF;
    EXECUTE 'SELECT EXISTS(SELECT FROM auth_schema.users WHERE id=$1 AND is_active)' INTO active USING rider;
    RETURN active;
END $$;

-- Shared-schema deployments can forget a deleted garage reference in the same transaction.
-- Returning the choice to private also rotates the consent token, invalidating any open form.
CREATE FUNCTION rides_schema.reset_removed_garage_bike() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.kind := 'NOT_DECIDED';
    NEW.share_with_ride := false;
    NEW.previous_revision := OLD.revision;
    NEW.revision := gen_random_uuid();
    RETURN NEW;
END $$;
CREATE TRIGGER reset_removed_garage_bike BEFORE UPDATE OF garage_bike_id ON rides_schema.ride_bike_choices
    FOR EACH ROW WHEN(OLD.garage_bike_id IS NOT NULL AND NEW.garage_bike_id IS NULL AND NEW.kind='GARAGE')
    EXECUTE FUNCTION rides_schema.reset_removed_garage_bike();

DO $$ BEGIN
    IF to_regclass('auth_schema.motorcycles') IS NOT NULL THEN
        ALTER TABLE rides_schema.ride_bike_choices ADD CONSTRAINT ride_bike_choice_garage
            FOREIGN KEY(garage_bike_id) REFERENCES auth_schema.motorcycles(id) ON DELETE SET NULL;
    END IF;
    IF to_regclass('auth_schema.users') IS NOT NULL THEN
        ALTER TABLE rides_schema.ride_bike_choices ADD CONSTRAINT ride_bike_choice_account
            FOREIGN KEY(user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE;
    END IF;
END $$;
