# Local Compose database and routing

Compose opens the database named by POSTGRES_DB on localhost port 5433. Auth, rides, rentals, events and chat migrate their own schemas there. The shared transaction lets account deletion clean records across services. Chat messages and receipts survive a service restart in the PostgreSQL volume.

## Upgrading a split-database installation

Stop writes and keep the original volume and backups. The PostgreSQL health check recognizes the new layout and keeps dependent services offline on unconverted volumes. Rehearse the following in a separate Compose project with unused ports or a separate host.

1. Take custom-format pg_dump backups of every source database and a pg_dumpall globals backup. Record user, ride, booking, ticket and chat counts. Verify restoration in isolation. In-memory chat history from the old setup has no SQL backup.
2. Initialize a fresh target using the new PostgreSQL service alone. Restore auth_schema and rides_schema, including their Flyway history tables. Restore rental_schema. If rental Flyway history lives in public on the old database, restore that history into rental_schema as well. Keep the original databases untouched.
3. Restore the event database into a scratch database. When its application tables live in public, move event-owned tables, functions, types and sequences into events_schema in the scratch copy. Include event_schema_migrations. Leave extension-owned objects in public. Dump and restore events_schema into the target. Restore chat_schema from its configured persistent store if present.
4. Check schema ownership, row counts, Flyway versions and constraints against the old stores. Bring up services against the target and verify login, ride access, a booking, chat across restart and deletion of a disposable account. Keep the previous volume offline for rollback until the migration has been accepted.

## Local road routing

Start a GraphHopper instance with a car profile and an imported regional road dataset on the Docker host at port 8989, or set GRAPHHOPPER_URL to the address of your existing engine reachable from the ride container. The default host.docker.internal alias is configured for Linux too. Check the engine’s /info and call the ride route endpoint with two points in its dataset. A road route requires the engine to be available. The standalone routing service accepts OSRM_BASE_URL and PHOTON_BASE_URL for its own providers.

## Disposable API checks

Start a fresh project with `docker compose --env-file .env.example -f docker-compose.yml -f tests/e2e-api/compose.fixture.yaml up --build -d` on an unused development host. The override captures verification email locally and supplies a synthetic road provider. Run `python3 -m pytest tests/e2e-api` after services are ready. The fixture reads the disposable mailbox through port 18086, so it works after delivered OTP payloads have been cleared.

## Rolling out the session check

Deploy Auth with its session-identity endpoint first. Check that a valid test session receives its user ID, and that the same session is rejected after logout. Then deploy consumers with AUTH_SERVICE_URL pointing to that Auth deployment. Ride, Rental, Events and Media need this dependency for signed requests. An unavailable authority should produce a temporary error on those protected paths. Keep readiness and cross-service logout checks in the rollout.

Stock Compose applies migrations through schema-java, schema-events and schema-access before the runtime containers start. See the [database operator guide](../DB/README.adoc) for service passwords and existing installations. Complete the rides and auth schema upgrades before enabling the new club summaries. Public photo responses now remove metadata. Invalidate existing public photo entries in any upstream cache after rolling out Media. Old immutable copies already stored by client devices can outlive the change.

## Event delivery recovery

The event publisher retries broker outages with bounded backoff. A broker rejection for an invalid or oversized record sets failed_at only on that record, preserving order for its aggregate. Monitor failed_at in events_schema.event_outbox and events_schema.operational_outbox. Inspect the record ID, creation time and retry count without copying payloads. After correcting the record or broker size limit, clear failed_at and set next_attempt_at to now() for that single ID in its owning table. Keep its original ID for consumer deduplication and verify that it and the next record are acknowledged.
