CREATE INDEX IF NOT EXISTS idx_rental_listings_location_gist ON rental_schema.rental_listings USING GIST (location);
