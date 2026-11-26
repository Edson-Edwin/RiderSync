CREATE INDEX bookings_listing_history ON rental_schema.bookings(listing_id,created_at DESC NULLS LAST,id);
