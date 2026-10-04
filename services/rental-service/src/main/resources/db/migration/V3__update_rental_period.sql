CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE rental_schema.bookings
  ALTER COLUMN rental_period TYPE TSTZRANGE
  USING tstzrange(lower(rental_period) AT TIME ZONE 'UTC', upper(rental_period) AT TIME ZONE 'UTC');
