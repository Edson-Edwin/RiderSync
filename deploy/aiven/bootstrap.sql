-- Run once against a NEW, empty Aiven database using the service admin account.
-- Existing production databases require a migration/backup review first.
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;
-- Continue with the owner-run migration jobs and service grants in DB/README.adoc.
