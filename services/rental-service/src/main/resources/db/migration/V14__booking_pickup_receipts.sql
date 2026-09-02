ALTER TABLE rental_schema.bookings
    ADD COLUMN bike_title text,
    ADD COLUMN agency_name text,
    ADD COLUMN pickup_address text,
    ADD COLUMN pickup_instructions text,
    ADD COLUMN pickup_contact text,
    ADD COLUMN rental_terms text,
    ADD COLUMN renter_name varchar(120),
    ADD COLUMN historical_details_available boolean NOT NULL DEFAULT false;

-- Older bookings can be identified from their listing. Never apply new private
-- pickup notes or terms retroactively and pass them off as the original terms.
UPDATE rental_schema.bookings b
SET bike_title = coalesce(nullif(trim(l.bike_title), ''), nullif(trim(concat_ws(' ', l.make, l.model)), '')),
    agency_name = CASE WHEN a.deleted_at IS NULL THEN a.name END,
    pickup_address = CASE WHEN a.deleted_at IS NULL THEN a.address END,
    pickup_contact = CASE WHEN a.deleted_at IS NULL THEN a.contact_info END
FROM rental_schema.rental_listings l JOIN rental_schema.agencies a ON a.id = l.agency_id
WHERE b.listing_id = l.id;

-- Capture the listing as part of the reservation insert, including inserts
-- from clients served by an older application during a rolling deployment.
CREATE FUNCTION rental_schema.capture_booking_pickup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT coalesce(nullif(trim(l.bike_title), ''), nullif(trim(concat_ws(' ', l.make, l.model)), '')),
           a.name, coalesce(nullif(trim(l.pickup_address), ''), a.address),
           l.pickup_instructions, coalesce(nullif(trim(l.pickup_contact), ''), a.contact_info), l.rental_terms
      INTO NEW.bike_title, NEW.agency_name, NEW.pickup_address, NEW.pickup_instructions, NEW.pickup_contact, NEW.rental_terms
      FROM rental_schema.rental_listings l JOIN rental_schema.agencies a ON a.id = l.agency_id
     WHERE l.id = NEW.listing_id AND a.deleted_at IS NULL;
    NEW.historical_details_available := FOUND;
    RETURN NEW;
END $$;
CREATE TRIGGER capture_booking_pickup BEFORE INSERT ON rental_schema.bookings
    FOR EACH ROW EXECUTE FUNCTION rental_schema.capture_booking_pickup();

CREATE TABLE rental_schema.booking_status_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    booking_id uuid NOT NULL REFERENCES rental_schema.bookings(id) ON DELETE CASCADE,
    status varchar(50) NOT NULL,
    changed_at timestamptz
);
CREATE INDEX booking_history_by_booking ON rental_schema.booking_status_history (booking_id, id);

-- Legacy rows retain their last known state. Earlier transition times were
-- never stored and updated_at can also be the time of a payment update.
INSERT INTO rental_schema.booking_status_history(booking_id, status, changed_at)
SELECT id, status, CASE WHEN status = 'PENDING' THEN created_at END
FROM rental_schema.bookings;

CREATE FUNCTION rental_schema.record_booking_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO rental_schema.booking_status_history(booking_id, status, changed_at)
        VALUES (NEW.id, NEW.status, clock_timestamp());
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER record_booking_status AFTER INSERT OR UPDATE OF status ON rental_schema.bookings
    FOR EACH ROW EXECUTE FUNCTION rental_schema.record_booking_status();
