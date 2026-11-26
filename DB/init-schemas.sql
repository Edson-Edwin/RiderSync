-- Applied by the PostGIS entrypoint to POSTGRES_DB on a fresh local volume.
-- Each service owns its schema. Account erasure spans them in one transaction.
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;

-- The healthcheck keeps old split-database volumes offline until an operator
-- restores and verifies them in the shared layout (docs/LOCAL_DATABASE.md).
CREATE TABLE public.ridersync_local_schema_layout (version integer PRIMARY KEY);
INSERT INTO public.ridersync_local_schema_layout VALUES (1);
