-- ─────────────────────────────────────────────────────────────────────────────
-- RiderSync Database Optimization Script
-- Run once on production after deployment.
--
-- What this does:
--   1. Drops redundant duplicate indexes (UNIQUE constraint already creates B-tree)
--   2. Adds the missing GiST spatial index on rental_listings.location
--   3. Drops the completely unused tracking_db
-- ─────────────────────────────────────────────────────────────────────────────

-- ── 1. auth_db: Drop redundant indexes ───────────────────────────────────────
\connect auth_db

-- idx_users_email is redundant: the UNIQUE constraint on email already creates
-- an implicit B-tree index. Having a second index wastes ~8MB and slows writes.
DROP INDEX IF EXISTS auth_schema.idx_users_email;

-- idx_refresh_tokens_token is redundant for the same reason.
DROP INDEX IF EXISTS auth_schema.idx_refresh_tokens_token;

-- ── 2. ride_db: Drop redundant indexes ───────────────────────────────────────
\connect ride_db

-- idx_rides_join_code is redundant: join_code VARCHAR(15) UNIQUE already has
-- an implicit B-tree index from the UNIQUE constraint.
DROP INDEX IF EXISTS rides_schema.idx_rides_join_code;

-- ── 3. rental_db: Add missing GiST spatial index ─────────────────────────────
\connect rental_db

-- rental_listings.location GEOGRAPHY(Point,4326) has no spatial index.
-- findAllActiveSortedByDistance and findNearbyActiveListings currently do a
-- full sequential scan computing spherical distance on every row.
-- This GiST index will make those queries use an index scan instead.
CREATE INDEX CONCURRENTLY IF NOT EXISTS
    idx_rental_listings_location_gist
    ON rental_schema.rental_listings
    USING GIST (location);

-- ── 4. Drop unused tracking_db ────────────────────────────────────────────────
-- tracking_db is initialized by init-schemas.sql but no service ever connects
-- to it. It still consumes PostgreSQL catalog memory and PostGIS resources.
-- WARNING: Only run this if you are certain no service uses tracking_db.
-- Uncomment to execute:
-- \connect postgres
-- DROP DATABASE IF EXISTS tracking_db;
