> For Render + Catalyst GPS + Aiven, use [HYBRID_DEPLOYMENT.md](HYBRID_DEPLOYMENT.md) and the `render.hybrid*.yaml` blueprints. This document describes the older topology.

# Four services on Render free

This Blueprint deploys auth, rides, rentals and events as separate Docker web
services. It is intended for intermittent demos: Render's free services sleep,
restart and share 750 instance-hours per workspace per month. Four simultaneously
running services consume four instance-hours each hour. No paid Render database,
disk, background worker or cron job is provisioned.

## 1. Create persistent dependencies first

Create free PostgreSQL, Valkey and Kafka services in Aiven. Render free PostgreSQL
expires after 30 days, so it is not used here. Aiven's free PostgreSQL has 1 GB of
storage and 20 connections; the four application pools together use at most 12
connections. Free services can stop after inactivity: check that Aiven services
are running before a demo.

Use a NEW empty PostgreSQL database for the first deployment. You can use one
database with isolated `auth_schema`, `rides_schema`, `rental_schema` and
`events_schema`. Tables are initialized by Flyway (Java services) and the embedded
event migration runner. Run these in a deployment job, then [grant the runtime roles](../DB/README.adoc). Only the deployment owner needs to create schemas and
install `postgis`, `btree_gist`, `pg_trgm` and `uuid-ossp` extensions. Do not import
`DB/init-schemas.sql` into this database: it is for the local Docker setup and
would create tables before their migrations run. For an existing database, migrate
or baseline its history separately; do not disable checksum validation.

Before deploying all four services together, run this once in the provider's SQL
editor to avoid two simultaneous deployments racing to create shared extensions:

```sql
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;
```

In Aiven Kafka, use the **SASL/SCRAM-SHA-256** endpoint, not the mTLS endpoint.
Copy the host:port, username, password and CA certificate. Create these five topics
and grant the application user produce/consume permissions:

```text
user.created
ride.events
rental.listing.events
rental.booking.events
events.integration
```

These four services fit the free five-topic limit because auth emails are delivered
directly over HTTPS in the Render profile. Adding telemetry/chat/other services
needs a new topic allocation or a different broker plan. Producers and outbox
workers run while each web service is awake and resume after its next real request.
Kafka does not wake a sleeping Render service. The ride user-created consumer
currently logs events; request-time user lookup uses auth's HTTPS endpoint instead.

Create a free Brevo account, verify an email sender and obtain a transactional
email API key. Create a free openrouteservice/HeiGIT API key for road directions
and matrices. This replaces the local GraphHopper container for the Render rides
profile. OTP/reset delivery uses the HTTPS email API; SMTP is blocked on Render
free. No mock OTP emails or simulated road distances are used in this profile.

## 2. Create the Blueprint

Push the code and `render.yaml` to the `microservices` branch. In Render, choose
**New > Blueprint**, connect this repository, select that branch and use
`render.yaml`. Confirm all FOUR web services have the **Free** plan.

Render prompts for every `sync: false` variable. Supply each runtime service's own database credentials. Enter the private signer, verification keys, MFA key and SOS key on Auth. The Blueprint copies the public verification keys to Events and references the internal-call token where needed. The public auth URL is wired automatically
from `RENDER_EXTERNAL_URL`; you do not need to guess a hostname before creation.

| Variable | Value |
| --- | --- |
| `JWT_SIGNING_PRIVATE_KEY`, `JWT_VERIFICATION_KEYS` | Private signer on Auth; public verification keys on Auth and Events. See [session keys](session-keys.md). |
| `INTERNAL_API_TOKEN` | Generated on auth and shared automatically with rides |
| `CORS_ORIGINS` | Exact Vercel/custom frontend origin, e.g. `https://ridersync.edsonedwinninan.online`; comma-separated if multiple; no trailing slash or wildcard |
| `SPRING_DATASOURCE_URL` | `jdbc:postgresql://HOST:PORT/DATABASE?sslmode=require` on the three Java services |
| `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` | PostgreSQL credentials |
| `DB_URL` | Event PostgreSQL URI: `postgresql://USER:URL_ENCODED_PASSWORD@HOST:PORT/DATABASE?sslmode=require` |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | Aiven Valkey values on Java services; username defaults to `default`, TLS is enabled |
| `REDIS_URL` | Events: `rediss://default:URL_ENCODED_PASSWORD@HOST:PORT` |
| `KAFKA_BOOTSTRAP_SERVERS` | Aiven Kafka SASL endpoint host:port, on all four services |
| `KAFKA_USERNAME`, `KAFKA_PASSWORD` | Kafka SASL credentials on all four services |
| `KAFKA_CA_PEM` | Full CA PEM text, including BEGIN/END lines and real newlines, on all four services |
| `BREVO_API_KEY`, `EMAIL_FROM` | Auth only: transactional API key and verified sender email |
| `AUTH_SERVICE_URL` | Wired automatically to auth's public HTTPS origin (no `/api/v1` suffix) |
| `ROUTING_API_KEY` | Rides only: openrouteservice API key |

Free Render services cannot receive private network traffic. Always use the auth
service's public HTTPS origin; its actual hostname may have an added suffix.
Internal user lookups require `X-Service-Token`; this secret belongs only in backend
environment settings. Hostnames in this guide are examples, not reserved names.
If you rotate a referenced secret manually, resync the Blueprint so the copies in
the other services update too. For manual service creation without the Blueprint,
supply the public verification keys to Events and the same internal-call token to Auth and Rides.

`sslmode=require` encrypts PostgreSQL traffic but does not authenticate the server
certificate. For verified identity, upload the database CA as a Render Secret File
and use `sslmode=verify-full&sslrootcert=/etc/secrets/ca.pem` in both JDBC/pgx URLs.
Valkey uses its public CA certificate; Kafka explicitly trusts the supplied CA.
Keep provider secrets out of the repository and frontend environment variables.

## 3. Connect the existing Vercel frontend

Set these PUBLIC URL variables in Vercel using the actual Render service origins,
then redeploy the frontend:

```text
VITE_AUTH_API_URL=https://ACTUAL_AUTH_HOST.onrender.com
VITE_RIDE_API_URL=https://ACTUAL_RIDES_HOST.onrender.com
VITE_RENTAL_API_URL=https://ACTUAL_RENTALS_HOST.onrender.com
VITE_EVENT_API_URL=https://ACTUAL_EVENTS_HOST.onrender.com
```

The API client routes auth/profile/garage/contacts, rides, rentals and events to
their respective services, uses bearer JWTs without cross-site cookies and allows
up to four minutes for cold starts. Java startup at a strict 0.1 CPU quota can take
several minutes; allow the first request to finish. Mutating requests without idempotency keys are not
automatically retried. `VITE_API_URL` continues to serve any other services through
your existing gateway; this Blueprint does not deploy uploads, chat, live tracking,
AI, geocoding or a mobile gateway. Those screens need their separate hosting plan.

## 4. Verify the deployed services

Public health checks are `/health` for Java services and `/health/ready` for events.
Each reports readiness only after its database is reachable. Wait for all four
services to become healthy, and perform these checks with test accounts:

1. Register, receive a real OTP, verify, log in and renew the session.
2. Request a password reset, receive the token email and confirm the new password.
3. Create a ride with two road waypoints, invite a second account by email, accept,
   update its lifecycle and check that unauthorized users cannot modify it.
4. Optimize a ride with three or more stops: the client sends ONE road-matrix
   request, preserves directed distances, caps optimization at 20 stops and uses
   50 solver iterations. Provider outages return 503 instead of fake estimates.
5. Onboard a rental owner/agency, list a bike, search nearby and create a booking.
   Verify a conflicting booking is rejected.
6. Create a public event, search nearby, RSVP, bookmark and cancel the RSVP.
7. Allow the services to sleep, then repeat read/login flows and verify persisted
   data remains. Pending outbox messages resume when their service wakes.

Email success means Brevo acknowledged the request; final inbox delivery depends
on provider/sender approval, quotas and recipient filtering. Hosted road routing
uses driving-car roads, not a motorcycle-specific legality profile. SMS/WhatsApp,
payment settlement and high-load availability are outside this free demo setup.

## Validation commands

Locally verified on 14 October 2026: all four deployment images started at
512 MiB / 0.1 CPU, and auth, ride/invitation/optimization, rental booking conflict,
event discovery/RSVP/bookmark, event restart persistence and Kafka outbox delivery
checks passed. Observed memory after these checks was approximately 234 MiB for
auth, 264 MiB for rides, 247 MiB for rentals and 5 MiB for events. Provider TLS and
actual inbox delivery still need checking after supplying live credentials.

```sh
mvn -B -ntp -pl services/auth-service,services/ride-service,services/rental-service test
cd services/event-service
go test -tags=nomsgpack ./...
cd ../../frontend
npm test -- src/__tests__/apiRouting.test.js src/__tests__/api.test.js src/__tests__/rentApi.test.js
npm run build
```

For a complete local check of the actual images at 512 MiB RAM and 0.1 CPU, run
`python3 tests/render/smoke.py` from the repository root. It uses fresh isolated
PostGIS/Redis/Kafka containers, HTTP email/routing fixtures and disposable test
accounts. Fixtures validate integration and units, not real provider delivery or
TLS. Containers and their test data are removed when the check finishes.

Use Java 21 and a running Docker daemon for Java/PostGIS integration tests. The Go
dependency download step retries three times with an HTTP/1.1 transport fallback;
test failures themselves are never retried or ignored.

## Provider references

- [Render free limits](https://render.com/docs/free)
- [Render Blueprint reference](https://render.com/docs/blueprint-spec)
- [Aiven PostgreSQL free](https://aiven.io/docs/products/postgresql/concepts/pg-free-tier)
- [Aiven Kafka free](https://aiven.io/docs/products/kafka/free-tier/kafka-free-tier)
- [Aiven Java Kafka setup](https://aiven.io/docs/products/kafka/howto/connect-with-java)
- [Brevo transactional API](https://developers.brevo.com/reference/send-transac-email)
- [HeiGIT free routing API](https://api.heigit.org/)
