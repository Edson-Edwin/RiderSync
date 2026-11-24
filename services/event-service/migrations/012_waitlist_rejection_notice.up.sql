-- A rejection leaves the queue and is communicated via the existing private registration-ended notice.
CREATE OR REPLACE FUNCTION notify_operational_rsvp() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE kind text; start_time timestamptz;
BEGIN
    SELECT start_at INTO start_time FROM events
        WHERE id=NEW.event_id AND status IN ('PUBLISHED','ONGOING');
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF NEW.status='GOING' THEN
        kind := CASE WHEN OLD.status='WAITLISTED' THEN 'EVENT_PROMOTED' ELSE 'EVENT_CONFIRMED' END;
    ELSIF NEW.status='WAITLISTED' THEN kind := 'EVENT_WAITLISTED';
    ELSIF NEW.status IN ('CANCELLED','REJECTED') THEN kind := 'EVENT_REGISTRATION_ENDED';
    ELSE RETURN NULL;
    END IF;
    PERFORM enqueue_operational_notice(NEW.user_id,NEW.event_id,kind,
        CASE WHEN NEW.status='GOING' THEN start_time END);
    RETURN NULL;
END $$;
