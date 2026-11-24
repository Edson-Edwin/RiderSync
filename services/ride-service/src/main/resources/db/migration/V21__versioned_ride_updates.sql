CREATE TABLE rides_schema.ride_plan_updates (
    ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
    version bigint NOT NULL CHECK (version>0),
    kind text NOT NULL CHECK (kind IN ('PLAN_CHANGED','CANCELLED')),
    actor_id uuid,
    changes jsonb NOT NULL CHECK (jsonb_typeof(changes)='array' AND jsonb_array_length(changes)>0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    last_reminder_at timestamptz,
    PRIMARY KEY(ride_id,version)
);
CREATE TABLE rides_schema.ride_plan_receipts (
    ride_id uuid NOT NULL, version bigint NOT NULL, user_id uuid NOT NULL,
    acknowledged_at timestamptz, reminded_at timestamptz,
    PRIMARY KEY(ride_id,version,user_id),
    FOREIGN KEY(ride_id,version) REFERENCES rides_schema.ride_plan_updates ON DELETE CASCADE,
    FOREIGN KEY(ride_id,user_id) REFERENCES rides_schema.ride_participants(ride_id,user_id) ON DELETE CASCADE
);
CREATE INDEX plan_receipt_by_member ON rides_schema.ride_plan_receipts(ride_id,user_id);
CREATE TABLE rides_schema.ride_plan_resends (
    ride_id uuid NOT NULL, version bigint NOT NULL, request_id uuid NOT NULL,
    PRIMARY KEY(ride_id,version,request_id),
    FOREIGN KEY(ride_id,version) REFERENCES rides_schema.ride_plan_updates ON DELETE CASCADE
);
CREATE TABLE rides_schema.ride_update_push_queue (
    id uuid PRIMARY KEY, ride_id uuid NOT NULL, version bigint NOT NULL, user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY(ride_id,version,user_id) REFERENCES rides_schema.ride_plan_receipts ON DELETE CASCADE
);
CREATE INDEX ride_update_push_by_recipient ON rides_schema.ride_update_push_queue(ride_id,version,user_id);

-- The in-app receipt, durable event and optional push job commit together.
-- Consumers receive identifiers only and must recheck current access.
CREATE FUNCTION rides_schema.enqueue_plan_notice(ride uuid, revision bigint, rider uuid, event_type text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE event_id uuid := gen_random_uuid();
BEGIN
    INSERT INTO rides_schema.ride_outbox(id,aggregate_key,payload) VALUES(event_id,ride::text,
       json_build_object('eventId',event_id,'eventType',event_type,'rideId',ride,'userId',rider,'version',revision)::text);
    -- A pending initial push and a newly requested reminder carry the same
    -- action. Replace the old job so a reconnecting device gets one prompt.
    DELETE FROM rides_schema.ride_update_push_queue WHERE ride_id=ride AND version=revision AND user_id=rider;
    INSERT INTO rides_schema.ride_update_push_queue(id,ride_id,version,user_id) VALUES(event_id,ride,revision,rider);
END;
$$;

CREATE FUNCTION rides_schema.notify_plan_recipient() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_type text;
BEGIN
    SELECT CASE kind WHEN 'CANCELLED' THEN 'RIDE_CANCELLED' ELSE 'RIDE_PLAN_CHANGED' END INTO STRICT event_type
        FROM rides_schema.ride_plan_updates WHERE ride_id=NEW.ride_id AND version=NEW.version;
    PERFORM rides_schema.enqueue_plan_notice(NEW.ride_id,NEW.version,NEW.user_id,event_type);
    RETURN NULL;
END;
$$;
CREATE TRIGGER notify_plan_recipient AFTER INSERT ON rides_schema.ride_plan_receipts
    FOR EACH ROW EXECUTE FUNCTION rides_schema.notify_plan_recipient();

CREATE FUNCTION rides_schema.publish_plan_update(ride uuid, actor uuid, update_kind text, diff jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE revision bigint;
BEGIN
    PERFORM 1 FROM rides_schema.rides WHERE id=ride FOR UPDATE;
    SELECT COALESCE(MAX(version),0)+1 INTO revision FROM rides_schema.ride_plan_updates WHERE ride_id=ride;
    INSERT INTO rides_schema.ride_plan_updates(ride_id,version,kind,actor_id,changes) VALUES(ride,revision,update_kind,actor,diff);
    -- An older delivery is no longer actionable once a newer plan exists.
    DELETE FROM rides_schema.ride_update_push_queue WHERE ride_id=ride;
    INSERT INTO rides_schema.ride_plan_receipts(ride_id,version,user_id)
        SELECT ride,revision,p.user_id FROM rides_schema.ride_participants p WHERE p.ride_id=ride AND p.status='ACCEPTED';
    RETURN revision;
END;
$$;

CREATE FUNCTION rides_schema.sync_plan_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status='ACCEPTED' THEN
        INSERT INTO rides_schema.ride_plan_receipts(ride_id,version,user_id)
            SELECT u.ride_id,u.version,NEW.user_id FROM rides_schema.ride_plan_updates u
            WHERE u.ride_id=NEW.ride_id ORDER BY u.version DESC LIMIT 1 ON CONFLICT DO NOTHING;
    ELSE
        DELETE FROM rides_schema.ride_plan_receipts WHERE ride_id=NEW.ride_id AND user_id=NEW.user_id;
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER add_plan_member AFTER INSERT ON rides_schema.ride_participants
    FOR EACH ROW WHEN (NEW.status='ACCEPTED') EXECUTE FUNCTION rides_schema.sync_plan_membership();
CREATE TRIGGER change_plan_member AFTER UPDATE OF status ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION rides_schema.sync_plan_membership();
