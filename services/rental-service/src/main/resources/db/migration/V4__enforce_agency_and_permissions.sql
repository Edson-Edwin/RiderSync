-- V4: Enforce Agency-only rentals and permissions

-- 1. Remove individual listings (as they are no longer supported and agency_id is becoming mandatory)
DELETE FROM rental_schema.rental_listings WHERE agency_id IS NULL;

-- 2. Drop the old check constraint
ALTER TABLE rental_schema.rental_listings DROP CONSTRAINT IF EXISTS chk_listing_type;

-- 3. Make agency_id mandatory
ALTER TABLE rental_schema.rental_listings ALTER COLUMN agency_id SET NOT NULL;

-- 4. Add the rental permission flag
ALTER TABLE rental_schema.rental_listings ADD COLUMN has_rental_permission BOOLEAN NOT NULL DEFAULT FALSE;

-- 5. Add strict agency check constraint
ALTER TABLE rental_schema.rental_listings ADD CONSTRAINT chk_listing_type_agency CHECK (listing_type = 'AGENCY');
