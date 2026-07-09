-- A dedicated queue keeps older relay versions from consuming newly introduced notices.
CREATE TABLE rides_schema.operational_outbox (LIKE rides_schema.ride_outbox INCLUDING ALL);

CREATE FUNCTION rides_schema.enqueue_operational_notice(rider uuid, object_id uuid, kind text, scheduled timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path FROM CURRENT SET TimeZone='UTC' AS $$
DECLARE
    notice uuid := gen_random_uuid();
    body jsonb;
BEGIN
    body := jsonb_build_object('notice_id',notice,'recipient_id',rider,'object_type','ride',
        'object_id',object_id,'kind',kind,'occurred_at',clock_timestamp(),'scheduled_at',scheduled);
    INSERT INTO rides_schema.operational_outbox(id,aggregate_key,payload) VALUES(notice, rider::text, body::text);
END $$;

CREATE FUNCTION rides_schema.notify_operational_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    ride uuid := COALESCE(NEW.ride_id,OLD.ride_id);
    rider uuid := COALESCE(NEW.user_id,OLD.user_id);
    departure timestamptz;
    kind text;
BEGIN
    SELECT CASE WHEN status IN ('PLANNED','PUBLISHED') AND NOT immediate_departure THEN scheduled_at END INTO departure
      FROM rides_schema.rides WHERE id=ride AND status IN ('PLANNED','PUBLISHED','ACTIVE');
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF TG_OP='DELETE' THEN
        IF OLD.status NOT IN ('ACCEPTED','INVITED','WAITLISTED','REQUESTED') THEN RETURN NULL; END IF;
        kind := 'RIDE_MEMBERSHIP_ENDED';
    ELSIF NEW.status='ACCEPTED' THEN
        kind := CASE WHEN OLD.status='WAITLISTED' THEN 'RIDE_PROMOTED' ELSE 'RIDE_CONFIRMED' END;
    ELSIF NEW.status='INVITED' THEN kind := 'RIDE_INVITED';
    ELSIF NEW.status='WAITLISTED' THEN kind := 'RIDE_WAITLISTED';
    ELSIF NEW.status='REJECTED' THEN kind := 'RIDE_MEMBERSHIP_ENDED';
    ELSE RETURN NULL;
    END IF;
    PERFORM rides_schema.enqueue_operational_notice(rider,ride,kind,
        CASE WHEN kind IN ('RIDE_CONFIRMED','RIDE_PROMOTED') THEN departure END);
    RETURN NULL;
END $$;
CREATE TRIGGER notice_ride_registration AFTER INSERT OR DELETE ON rides_schema.ride_participants
    FOR EACH ROW EXECUTE FUNCTION rides_schema.notify_operational_membership();
CREATE TRIGGER notice_ride_membership_change AFTER UPDATE OF status ON rides_schema.ride_participants
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION rides_schema.notify_operational_membership();

CREATE FUNCTION rides_schema.notify_operational_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- One source update, including venue-only and briefing changes. New receipts
    -- generated later when another member joins must not re-enqueue an old change.
    PERFORM rides_schema.enqueue_operational_notice(member.user_id,r.id,'RIDE_CHANGED',
            CASE WHEN r.status IN ('PLANNED','PUBLISHED') AND NOT r.immediate_departure THEN r.scheduled_at END)
        FROM rides_schema.rides r CROSS JOIN LATERAL (
            SELECT p.user_id FROM rides_schema.ride_participants p WHERE p.ride_id=r.id AND p.status='ACCEPTED'
            UNION SELECT r.creator_id WHERE r.creator_id IS NOT NULL
        ) member WHERE r.id=NEW.ride_id;
    RETURN NULL;
END $$;
CREATE TRIGGER notice_ride_plan AFTER INSERT ON rides_schema.ride_plan_updates
    FOR EACH ROW WHEN (NEW.kind='PLAN_CHANGED') EXECUTE FUNCTION rides_schema.notify_operational_plan();

CREATE FUNCTION rides_schema.notify_operational_ride_status() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind text;
BEGIN
    IF TG_OP='DELETE' THEN
        IF OLD.status IN ('CANCELLED','COMPLETED') THEN RETURN OLD; END IF;
        kind := 'RIDE_CANCELLED';
    ELSIF NEW.status='ACTIVE' THEN kind := 'RIDE_STARTED';
    ELSIF NEW.status='CANCELLED' THEN kind := 'RIDE_CANCELLED';
    ELSE RETURN NEW;
    END IF;
    PERFORM rides_schema.enqueue_operational_notice(user_id,OLD.id,kind,NULL)
        FROM (SELECT p.user_id FROM rides_schema.ride_participants p WHERE p.ride_id=OLD.id AND
                (p.status='ACCEPTED' OR (kind='RIDE_CANCELLED' AND p.status IN ('WAITLISTED','INVITED','REQUESTED')))
              UNION SELECT OLD.creator_id WHERE OLD.creator_id IS NOT NULL) member;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER notice_ride_status AFTER UPDATE OF status ON rides_schema.rides
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
    EXECUTE FUNCTION rides_schema.notify_operational_ride_status();
CREATE TRIGGER notice_deleted_ride BEFORE DELETE ON rides_schema.rides
    FOR EACH ROW EXECUTE FUNCTION rides_schema.notify_operational_ride_status();

DO $$ BEGIN
    PERFORM rides_schema.enqueue_operational_notice(member.user_id,r.id,'REMINDER_SEED',r.scheduled_at)
        FROM rides_schema.rides r CROSS JOIN LATERAL (
            SELECT p.user_id FROM rides_schema.ride_participants p WHERE p.ride_id=r.id AND p.status='ACCEPTED'
            UNION SELECT r.creator_id WHERE r.creator_id IS NOT NULL
        ) member WHERE r.status IN ('PLANNED','PUBLISHED') AND r.scheduled_at>now() AND NOT r.immediate_departure;
END $$;
