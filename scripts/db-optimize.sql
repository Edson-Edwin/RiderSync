-- Read-only diagnostics. Connect to the database containing rental_schema.
-- Set lon, lat and radius (metres) to representative synthetic values with psql -v.
SELECT version, description, success
FROM rental_schema.flyway_schema_history
WHERE version = '7';

SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname = 'rental_schema' AND tablename = 'rental_listings';

-- Staging only. EXPLAIN ANALYZE executes the SELECT. Check row counts, buffer
-- reads and the scan type before considering any new Flyway migration.
\if :{?radius}
EXPLAIN (ANALYZE, BUFFERS)
SELECT id FROM rental_schema.rental_listings
WHERE status = 'ACTIVE' AND ST_DWithin(location,
    ST_SetSRID(ST_MakePoint(:'lon'::float, :'lat'::float), 4326)::geography, :'radius'::float);
\endif
