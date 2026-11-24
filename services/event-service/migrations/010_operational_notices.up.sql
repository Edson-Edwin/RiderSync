-- A dedicated queue keeps older relay versions from consuming newly introduced notices.
CREATE TABLE operational_outbox (
    id uuid PRIMARY KEY, recipient_id uuid NOT NULL, payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX operational_outbox_pending ON operational_outbox(created_at,id);

CREATE FUNCTION enqueue_operational_notice(rider uuid, object_id uuid, kind text, scheduled timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path FROM CURRENT SET TimeZone='UTC' AS $$
DECLARE
    notice uuid := gen_random_uuid();
    body jsonb;
BEGIN
    body := jsonb_build_object('notice_id',notice,'recipient_id',rider,'object_type','event',
        'object_id',object_id,'kind',kind,'occurred_at',clock_timestamp(),'scheduled_at',scheduled);
    INSERT INTO operational_outbox(id,recipient_id,payload) VALUES(notice, rider, body);
END $$;

CREATE FUNCTION notify_operational_rsvp() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE kind text; start_time timestamptz;
BEGIN
    SELECT start_at INTO start_time FROM events
        WHERE id=NEW.event_id AND status IN ('PUBLISHED','ONGOING');
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF NEW.status='GOING' THEN
        kind := CASE WHEN OLD.status='WAITLISTED' THEN 'EVENT_PROMOTED' ELSE 'EVENT_CONFIRMED' END;
    ELSIF NEW.status='WAITLISTED' THEN kind := 'EVENT_WAITLISTED';
    ELSIF NEW.status='CANCELLED' THEN kind := 'EVENT_REGISTRATION_ENDED';
    ELSE RETURN NULL;
    END IF;
    PERFORM enqueue_operational_notice(NEW.user_id,NEW.event_id,kind,
        CASE WHEN NEW.status='GOING' THEN start_time END);
    RETURN NULL;
END $$;
CREATE TRIGGER notice_new_rsvp AFTER INSERT ON event_attendees
    FOR EACH ROW EXECUTE FUNCTION notify_operational_rsvp();
CREATE TRIGGER notice_changed_rsvp AFTER UPDATE OF status ON event_attendees
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION notify_operational_rsvp();

CREATE FUNCTION notify_operational_event() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE kind text;
BEGIN
    IF NEW.status IN ('CANCELLED','DELETED') AND OLD.status NOT IN ('CANCELLED','DELETED','COMPLETED') THEN
        kind := 'EVENT_CANCELLED';
    ELSIF NEW.status='COMPLETED' AND OLD.status<>'COMPLETED' THEN kind := 'EVENT_ENDED';
    ELSIF NEW.status IN ('PUBLISHED','ONGOING') AND
        ROW(NEW.start_at,NEW.end_at,NEW.venue_changed_at) IS DISTINCT FROM ROW(OLD.start_at,OLD.end_at,OLD.venue_changed_at) THEN
        kind := 'EVENT_CHANGED';
    ELSE RETURN NULL;
    END IF;
    PERFORM enqueue_operational_notice(a.user_id,NEW.id,kind,
            CASE WHEN kind='EVENT_CHANGED' AND a.status='GOING' THEN NEW.start_at END)
        FROM event_attendees a WHERE a.event_id=NEW.id AND a.status IN ('GOING','WAITLISTED');
    RETURN NULL;
END $$;
CREATE TRIGGER notice_event_change AFTER UPDATE OF status,start_at,end_at,venue_changed_at ON events
    FOR EACH ROW EXECUTE FUNCTION notify_operational_event();

DO $$ BEGIN
    PERFORM enqueue_operational_notice(a.user_id,e.id,'REMINDER_SEED',e.start_at)
        FROM events e JOIN event_attendees a ON a.event_id=e.id
        WHERE e.status='PUBLISHED' AND e.start_at>now() AND a.status='GOING';
END $$;
