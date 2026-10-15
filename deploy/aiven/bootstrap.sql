-- Run once against a NEW, empty Aiven database using the service admin account.
-- Existing production databases require a migration/backup review first.
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;
-- Services create and migrate auth_schema, rides_schema, rental_schema,
-- events_schema, and chat_schema themselves. Do not import local init-db.sql.
