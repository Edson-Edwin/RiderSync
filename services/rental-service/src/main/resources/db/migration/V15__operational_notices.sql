-- A dedicated queue keeps older relay versions from consuming newly introduced notices.
CREATE TABLE rental_schema.operational_outbox (
    id uuid PRIMARY KEY, recipient_id uuid NOT NULL, payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX operational_outbox_pending ON rental_schema.operational_outbox(created_at,id);

CREATE FUNCTION rental_schema.enqueue_operational_notice(rider uuid, object_id uuid, kind text, scheduled timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path FROM CURRENT SET TimeZone='UTC' AS $$
DECLARE
    notice uuid := gen_random_uuid();
    body jsonb;
BEGIN
    body := jsonb_build_object('notice_id',notice,'recipient_id',rider,'object_type','booking',
        'object_id',object_id,'kind',kind,'occurred_at',clock_timestamp(),'scheduled_at',scheduled);
    INSERT INTO rental_schema.operational_outbox(id,recipient_id,payload) VALUES(notice, rider, body);
END $$;

CREATE FUNCTION rental_schema.notify_operational_booking() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind text; pickup timestamptz; agency_owner uuid;
BEGIN
    kind := CASE NEW.status
        WHEN 'PENDING' THEN 'BOOKING_REQUESTED' WHEN 'CONFIRMED' THEN 'BOOKING_CONFIRMED'
        WHEN 'CANCELLED' THEN 'BOOKING_CANCELLED' WHEN 'EXPIRED' THEN 'BOOKING_EXPIRED'
        WHEN 'ACTIVE' THEN 'BOOKING_ACTIVE' WHEN 'COMPLETED' THEN 'BOOKING_COMPLETED' END;
    IF kind IS NULL THEN RETURN NULL; END IF;
    IF NEW.status='CONFIRMED' THEN pickup := lower(NEW.rental_period); END IF;
    PERFORM rental_schema.enqueue_operational_notice(NEW.renter_user_id,NEW.id,kind,pickup);
    SELECT owner_user_id INTO agency_owner FROM rental_schema.rental_listings WHERE id=NEW.listing_id;
    IF agency_owner IS NOT NULL AND agency_owner<>NEW.renter_user_id THEN
        PERFORM rental_schema.enqueue_operational_notice(agency_owner,NEW.id,kind,pickup);
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER notice_booking_request AFTER INSERT ON rental_schema.bookings
    FOR EACH ROW EXECUTE FUNCTION rental_schema.notify_operational_booking();
CREATE TRIGGER notice_booking_transition AFTER UPDATE OF status ON rental_schema.bookings
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION rental_schema.notify_operational_booking();

DO $$ BEGIN
    PERFORM rental_schema.enqueue_operational_notice(recipient.user_id,b.id,'REMINDER_SEED',lower(b.rental_period))
        FROM rental_schema.bookings b JOIN rental_schema.rental_listings l ON l.id=b.listing_id
        CROSS JOIN LATERAL (SELECT b.renter_user_id AS user_id UNION SELECT l.owner_user_id) recipient
        WHERE b.status='CONFIRMED' AND lower(b.rental_period)>now();
END $$;
