ALTER TABLE rental_schema.rental_listings
    ADD COLUMN included_mileage varchar(500), ADD COLUMN fuel_policy varchar(500), ADD COLUMN pickup_hours varchar(500);
ALTER TABLE rental_schema.bookings
    ADD COLUMN included_mileage varchar(500), ADD COLUMN fuel_policy varchar(500), ADD COLUMN pickup_hours varchar(500);

-- Write the reviewable terms for new bookings only. Historical receipts keep their original unknowns.
CREATE FUNCTION rental_schema.capture_trip_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    SELECT l.rental_terms, l.included_mileage, l.fuel_policy, l.pickup_hours
      INTO NEW.rental_terms, NEW.included_mileage, NEW.fuel_policy, NEW.pickup_hours
      FROM rental_schema.rental_listings l WHERE l.id=NEW.listing_id;
    RETURN NEW;
END $$;
CREATE TRIGGER capture_trip_terms BEFORE INSERT ON rental_schema.bookings
    FOR EACH ROW EXECUTE FUNCTION rental_schema.capture_trip_terms();
