CREATE VIEW erasure_accounts_v1 AS
    SELECT creator_id AS user_id FROM events WHERE status!='DELETED'
    UNION ALL SELECT user_id FROM event_attendees
    UNION ALL SELECT user_id FROM event_bookmarks
    UNION ALL SELECT user_id FROM event_tickets;

CREATE FUNCTION erase_account_v1(account uuid, repair boolean)
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    affected record;
    promoted uuid;
BEGIN
    PERFORM e.id FROM events e WHERE e.creator_id=account
        OR EXISTS (SELECT FROM event_attendees a WHERE a.event_id=e.id AND a.user_id=account)
        ORDER BY e.id FOR UPDATE;
    IF EXISTS (SELECT FROM event_tickets t JOIN events e ON e.id=t.event_id
               WHERE (t.user_id=account OR e.creator_id=account)
               AND t.price_paid>0 AND t.status NOT IN ('REFUNDED','CANCELLED')) THEN
        RETURN NEXT account;
        IF NOT repair THEN RETURN; END IF;
    END IF;

    FOR affected IN SELECT e.id,e.creator_id FROM events e WHERE e.creator_id=account
        OR EXISTS (SELECT FROM event_attendees a WHERE a.event_id=e.id AND a.user_id=account)
        ORDER BY e.id FOR UPDATE
    LOOP
        IF affected.creator_id=account THEN
            UPDATE events SET status='DELETED',visibility='PRIVATE',title='Deleted event',description=NULL,
                cover_image_url=NULL,version=version+1,updated_at=now() WHERE id=affected.id;
        END IF;
        DELETE FROM event_attendees WHERE event_id=affected.id AND user_id=account;
        UPDATE events SET attendee_count=(SELECT count(*) FROM event_attendees
                WHERE event_id=affected.id AND status='GOING'),
            version=version+1,updated_at=now() WHERE id=affected.id;
        UPDATE event_attendees a SET status='GOING',updated_at=now()
            WHERE a.event_id=affected.id AND a.user_id=(
                SELECT w.user_id FROM event_attendees w JOIN events e ON e.id=w.event_id
                WHERE w.event_id=affected.id AND w.status='WAITLISTED' AND e.capacity IS NOT NULL
                    AND e.attendee_count<e.capacity AND NOT e.is_paid AND e.status IN ('PUBLISHED','ONGOING')
                ORDER BY w.created_at,w.user_id LIMIT 1)
            RETURNING a.user_id INTO promoted;
        IF FOUND THEN
            UPDATE events SET attendee_count=attendee_count+1 WHERE id=affected.id;
            INSERT INTO event_outbox(aggregate_type,aggregate_id,event_type,payload)
                VALUES('event',affected.id,'WAITLIST_PROMOTED',
                    jsonb_build_object('event_id',affected.id,'user_id',promoted));
        END IF;
    END LOOP;
    DELETE FROM event_bookmarks WHERE user_id=account;
    DELETE FROM event_tickets WHERE user_id=account AND price_paid=0;
END;
$$;

-- Pin the trusted owner schema and keep temporary relations last. The caller's
-- path and public schema cannot override unqualified names in the function.
DO $$
BEGIN
    EXECUTE format('ALTER FUNCTION %I.erase_account_v1(uuid,boolean) SET search_path TO pg_catalog,%I,pg_temp',
                   current_schema(), current_schema());
END;
$$;
REVOKE ALL ON FUNCTION erase_account_v1(uuid,boolean) FROM PUBLIC;
