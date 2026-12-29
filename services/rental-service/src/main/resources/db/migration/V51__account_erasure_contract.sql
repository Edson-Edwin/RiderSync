CREATE VIEW rental_schema.erasure_accounts_v1 AS
    SELECT owner_user_id AS user_id FROM rental_schema.agencies WHERE deleted_at IS NULL
    UNION ALL SELECT owner_user_id FROM rental_schema.rental_listings WHERE status='ACTIVE'
    UNION ALL SELECT renter_user_id FROM rental_schema.bookings WHERE status IN ('PENDING','CONFIRMED','ACTIVE')
    UNION ALL SELECT user_id FROM rental_schema.rental_owners;

-- Active bookings block live deletion. During legacy repair they survive and
-- their IDs are returned to Auth for one support case per affected booking.
CREATE FUNCTION rental_schema.erase_account_v1(account uuid, repair boolean)
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    booking record;
BEGIN
    FOR booking IN
        SELECT b.id,b.status FROM rental_schema.bookings b
        JOIN rental_schema.rental_listings l ON l.id=b.listing_id
        WHERE b.renter_user_id=account OR l.owner_user_id=account
        ORDER BY b.id FOR UPDATE OF b
    LOOP
        IF booking.status='ACTIVE' THEN
            RETURN NEXT booking.id;
            IF NOT repair THEN RETURN; END IF;
        ELSIF booking.status IN ('PENDING','CONFIRMED') THEN
            UPDATE rental_schema.bookings SET status='CANCELLED',updated_at=now() WHERE id=booking.id;
            INSERT INTO rental_schema.outbox_events(id,aggregate_type,aggregate_id,event_type,payload)
            VALUES(gen_random_uuid(),'booking',booking.id::text,'BOOKING_STATUS_CHANGED',
                   json_build_object('bookingId',booking.id,'newStatus','CANCELLED','reason','ACCOUNT_DELETED')::text);
        END IF;
    END LOOP;

    UPDATE rental_schema.rental_listings SET status='INACTIVE',description=NULL,primary_image_url=NULL,
        pickup_address=NULL,pickup_contact=NULL,pickup_instructions=NULL,rental_terms=NULL,updated_at=now()
        WHERE owner_user_id=account;
    UPDATE rental_schema.bookings SET renter_name=NULL WHERE renter_user_id=account;
    UPDATE rental_schema.bookings b SET agency_name=NULL,pickup_address=NULL,pickup_instructions=NULL,
        pickup_contact=NULL,rental_terms=NULL FROM rental_schema.rental_listings l
        WHERE l.id=b.listing_id AND l.owner_user_id=account;
    DELETE FROM rental_schema.rental_listing_photos WHERE listing_id IN
        (SELECT id FROM rental_schema.rental_listings WHERE owner_user_id=account);
    UPDATE rental_schema.agencies SET name='Deleted agency',contact_info=NULL,address=NULL,location=NULL,
        license_number=NULL,license_validity=NULL,licensing_authority=NULL,verification_status='REJECTED',
        verification_note='Account deleted',deleted_at=now(),updated_at=now() WHERE owner_user_id=account;
    DELETE FROM rental_schema.rental_owners WHERE user_id=account;
END;
$$;

REVOKE ALL ON FUNCTION rental_schema.erase_account_v1(uuid,boolean) FROM PUBLIC;
