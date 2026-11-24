-- A garage motorcycle imported twice remains one physical unit for its owner.
-- Old listings with no usable motorcycle ID keep independent inventory.
CREATE FUNCTION rental_schema.fleet_unit_key(listing uuid, motorcycle uuid) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE WHEN motorcycle IS NULL OR motorcycle='00000000-0000-0000-0000-000000000000'::uuid
                THEN 'listing/' || listing::text ELSE 'garage/' || motorcycle::text END;
$$;
CREATE INDEX fleet_physical_listings ON rental_schema.rental_listings
    (owner_user_id,rental_schema.fleet_unit_key(id,motorcycle_id));

CREATE FUNCTION rental_schema.lock_fleet_unit(unit uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE physical_key text;
BEGIN
    SELECT owner_user_id::text || '/' || rental_schema.fleet_unit_key(id,motorcycle_id)
        INTO STRICT physical_key FROM rental_schema.rental_listings WHERE id=unit FOR UPDATE;
    PERFORM pg_advisory_xact_lock(hashtextextended('rental-fleet/' || physical_key,0));
END $$;
CREATE TABLE rental_schema.fleet_blocks (
    listing_id uuid NOT NULL,
    motorcycle_id uuid,
    id uuid NOT NULL,
    owner_user_id uuid NOT NULL,
    kind text NOT NULL CHECK(kind IN ('MAINTENANCE','EXTERNAL_RESERVATION','TURNAROUND','OTHER')),
    note text NOT NULL CHECK(length(btrim(note)) BETWEEN 1 AND 240),
    period tstzrange NOT NULL CHECK(NOT isempty(period) AND lower_inc(period) AND NOT upper_inc(period)
                                    AND NOT lower_inf(period) AND NOT upper_inf(period)),
    revision bigint NOT NULL CHECK(revision>0),
    removed_at timestamptz,
    PRIMARY KEY(id),
    EXCLUDE USING gist (owner_user_id WITH =,(rental_schema.fleet_unit_key(listing_id,motorcycle_id)) WITH =,period WITH &&) WHERE (removed_at IS NULL)
);
CREATE INDEX fleet_blocks_by_owner ON rental_schema.fleet_blocks(owner_user_id);
CREATE INDEX fleet_blocks_start ON rental_schema.fleet_blocks(listing_id,lower(period),id) WHERE removed_at IS NULL;
-- Retain superseded/deleted intervals even after the physical listing is decommissioned.
CREATE TABLE rental_schema.fleet_block_history (
    listing_id uuid NOT NULL,
    motorcycle_id uuid,
    id uuid NOT NULL,
    revision bigint NOT NULL,
    owner_user_id uuid NOT NULL,
    kind text NOT NULL,
    note text NOT NULL,
    period tstzrange NOT NULL,
    action text NOT NULL CHECK(action IN ('CREATED','UPDATED','REMOVED')),
    changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(listing_id,id,revision)
);
CREATE INDEX fleet_block_history_page ON rental_schema.fleet_block_history(owner_user_id,listing_id,changed_at DESC,id,revision DESC);

CREATE FUNCTION rental_schema.fleet_conflicts(unit uuid, requested tstzrange, editing uuid)
RETURNS TABLE(type text,id uuid,status text,period tstzrange) LANGUAGE sql STABLE AS $$
    WITH target AS (
        SELECT owner_user_id, rental_schema.fleet_unit_key(id,motorcycle_id) AS key
        FROM rental_schema.rental_listings WHERE id=unit
    )
    SELECT 'BOOKING'::text,b.id,b.status::text,b.rental_period FROM target t
    JOIN rental_schema.rental_listings l ON l.owner_user_id=t.owner_user_id AND rental_schema.fleet_unit_key(l.id,l.motorcycle_id)=t.key
    JOIN rental_schema.bookings b ON b.listing_id=l.id
    WHERE b.status IN ('PENDING','CONFIRMED','ACTIVE') AND b.rental_period && requested
    UNION ALL
    SELECT 'BLOCK'::text,s.id,s.kind,s.period FROM target t JOIN rental_schema.fleet_blocks s ON s.owner_user_id=t.owner_user_id
        AND rental_schema.fleet_unit_key(s.listing_id,s.motorcycle_id)=t.key
    WHERE s.removed_at IS NULL AND s.id IS DISTINCT FROM editing AND s.period && requested;
$$;

-- Serialize crossing writes on the same listing even from older application
-- versions or direct maintenance tools. The regular booking exclusion still
-- arbitrates concurrent bookings, including retries and status transitions.
CREATE FUNCTION rental_schema.protect_block_from_booking() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE active_alias uuid;
BEGIN
    IF TG_OP='INSERT' THEN
        PERFORM rental_schema.lock_fleet_unit(NEW.listing_id);
        SELECT owner_user_id,motorcycle_id INTO STRICT NEW.owner_user_id,NEW.motorcycle_id FROM rental_schema.rental_listings WHERE id=NEW.listing_id;
    ELSE
        IF ROW(NEW.listing_id,NEW.motorcycle_id,NEW.owner_user_id) IS DISTINCT FROM ROW(OLD.listing_id,OLD.motorcycle_id,OLD.owner_user_id) THEN
            RAISE EXCEPTION 'Block inventory identity is immutable' USING ERRCODE='23514';
        END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended('rental-fleet/'||NEW.owner_user_id::text||'/'||
            rental_schema.fleet_unit_key(NEW.listing_id,NEW.motorcycle_id),0));
    END IF;
    IF NEW.removed_at IS NOT NULL THEN RETURN NEW; END IF;
    SELECT id INTO STRICT active_alias FROM rental_schema.rental_listings
        WHERE owner_user_id=NEW.owner_user_id AND rental_schema.fleet_unit_key(id,motorcycle_id)=rental_schema.fleet_unit_key(NEW.listing_id,NEW.motorcycle_id)
        ORDER BY id LIMIT 1;
    IF EXISTS(SELECT 1 FROM rental_schema.fleet_conflicts(active_alias,NEW.period,NEW.id)) THEN
        RAISE EXCEPTION 'Unit unavailable for requested interval' USING ERRCODE='23P01';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_fleet_block BEFORE INSERT OR UPDATE ON rental_schema.fleet_blocks
    FOR EACH ROW EXECUTE FUNCTION rental_schema.protect_block_from_booking();

CREATE FUNCTION rental_schema.protect_booking_from_block() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status NOT IN ('PENDING','CONFIRMED','ACTIVE') THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND OLD.status IN ('PENDING','CONFIRMED','ACTIVE') AND
        OLD.listing_id=NEW.listing_id AND OLD.rental_period=NEW.rental_period THEN RETURN NEW; END IF;
    PERFORM rental_schema.lock_fleet_unit(NEW.listing_id);
    IF EXISTS(SELECT 1 FROM rental_schema.fleet_conflicts(NEW.listing_id,NEW.rental_period,NULL) c
              WHERE c.type='BLOCK' OR c.id<>NEW.id) THEN
        RAISE EXCEPTION 'Unit unavailable for requested interval' USING ERRCODE='23P01';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER protect_new_booking BEFORE INSERT OR UPDATE OF status,rental_period,listing_id ON rental_schema.bookings
    FOR EACH ROW EXECUTE FUNCTION rental_schema.protect_booking_from_block();

CREATE FUNCTION rental_schema.record_fleet_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO rental_schema.fleet_block_history(listing_id,motorcycle_id,id,revision,owner_user_id,kind,note,period,action)
        VALUES(NEW.listing_id,NEW.motorcycle_id,NEW.id,NEW.revision,NEW.owner_user_id,NEW.kind,NEW.note,NEW.period,
               CASE WHEN TG_OP='INSERT' THEN 'CREATED' WHEN NEW.removed_at IS NOT NULL THEN 'REMOVED' ELSE 'UPDATED' END);
    RETURN NULL;
END $$;
CREATE TRIGGER record_fleet_change AFTER INSERT OR UPDATE ON rental_schema.fleet_blocks
    FOR EACH ROW EXECUTE FUNCTION rental_schema.record_fleet_change();

DO $$ BEGIN
    IF to_regprocedure('auth_schema.install_account_guard(regclass,text[])') IS NOT NULL THEN
        PERFORM auth_schema.install_account_guard('rental_schema.fleet_blocks'::regclass,ARRAY['owner_user_id']);
        PERFORM auth_schema.install_account_guard('rental_schema.fleet_block_history'::regclass,ARRAY['owner_user_id']);
    END IF;
END $$;
