> For Render + Catalyst GPS + Aiven, use [HYBRID_DEPLOYMENT.md](HYBRID_DEPLOYMENT.md) and the `render.hybrid*.yaml` blueprints. This document describes the older topology.

# RiderSync always-on Render deployment

This is a deployment candidate, not evidence that a live environment has passed
acceptance. No paid resources are created by committing this configuration.

## Choose the correct Blueprint

- `render.yaml`: the existing four-service free demo. Auth sends email directly
  over HTTPS. Sleeping and shared free runtime limits still apply.
- `render.production.yaml`: nine always-on paid instances: auth, rides, rentals,
  events, GPS, realtime, chat, notifications (a background worker), and Nginx.
  The current minimum plan ID is `0.5c-512mb` for each instance. Review Render's
  cost estimate before applying. Databases, broker, email and routing are external.

Use **one** Blueprint for these service names. To promote an existing demo,
change its Blueprint path and review the plan changes; do not manage the same
services from two Blueprints. User approval is still required before any paid
creation or upgrade. This repository change itself deploys nothing.

Render explicitly advises against free instances for production. Free services
sleep after 15 minutes without inbound traffic and share 750 runtime hours per
workspace per month. Kafka traffic does not provide an availability guarantee.
SSE heartbeats do not make background workers reliable on a sleeping free tier.
A worker must stay running, and its broker must stay available as well.

Sources: [Render Free](https://render.com/docs/free),
[Blueprint reference](https://render.com/docs/blueprint-spec),
[WebSockets](https://render.com/docs/websocket),
[background workers](https://render.com/docs/background-workers).

## Storage and credentials

Follow the database/extension setup in `RENDER_FREE_DEPLOYMENT.md` for the first
four services. Use a production PostgreSQL service with backups, tested restore,
TLS, enough disk and connection capacity; an expiring database is unsuitable.
Chat adds `chat_schema.messages` to the same database, with a two-connection
pool. Its schema bootstrap is serialized with an advisory transaction lock.
Auth/rides/rentals each use three connections and events three: budget at least
14 application connections plus migration, administration and rolling-deploy
headroom. Separate credentials per schema are recommended before launch; the
Blueprint shares existing credentials to support the current single-database
layout. When separating roles, replace the relevant environment references.

`DB_URL` on events is reused by chat. Use `sslmode=verify-full` and your provider's
CA setup. Hosted chat refuses a plaintext database connection. Configure
`REDIS_URL` on events using `rediss://default:PASSWORD@HOST:PORT`; GPS and realtime
reuse it and require TLS in hosted mode. URL-encode passwords. A Valkey/Redis
restart may remove transient live locations; PostgreSQL holds durable chat and
ride history. Do not use Redis Pub/Sub as a durable event history.

Supply the existing auth environment prompts for JWT, CORS, PostgreSQL,
Kafka, Brevo and sender address. Put actual credentials in Render, never Git.
`CORS_ORIGINS` is a comma-separated list of exact HTTPS frontend origins with no
trailing slash or wildcard. Keep JWT and internal-token values stable during
promotion. Resync references after secret rotation, then redeploy dependents.

Kafka uses TLS with hostname verification, optional `KAFKA_CA_PEM`, and
SCRAM-SHA-256 by default. A comma-separated bootstrap list is supported. Create
these **ten** topics before starting the applications:

```
user.created
ride.events
rental.listing.events
rental.booking.events
events.integration
ride-telemetry
otp.requested
password.reset.requested
security.login
notification.dlq
```

The earlier five-topic free-broker design does not fit this topology. Select a
broker tier that supports all topics, retention, continuous operation and required
throughput. Use broker ACLs: only realtime may produce `ride-telemetry`; GPS only
consumes it. Notification workers consume the three email topics and produce the
DLQ. Restrict DLQ access because payloads contain email addresses and expiring
credentials. Use short retention for email/DLQ topics and an explicit expiration
policy for the product. Use replicated topics for broker failure resilience.

The production Blueprint sets auth's `EMAIL_DELIVERY_MODE=kafka`. Auth's existing
SQL outbox retries publishing; the worker discards expired credential events and sends valid ones via Brevo HTTPS, which also works
where SMTP is blocked. Leave this setting `direct` for the free four-service
Blueprint. Do not enable both delivery paths for the same events. The worker
currently implements OTP and password-reset email; push, SMS and ride reminder
notifications are separate features, not implied by deploying this worker.

The worker never reports successful delivery because SMTP configuration is
absent. Local mock mode requires explicit `EMAIL_MOCK=true` and is rejected by
the hosted path. HTTP provider errors are retried, then written to
`notification.dlq`; the input offset is committed only after delivery or a
broker-acknowledged DLQ write. Failed commits are retried before fetching another
message. This is at-least-once delivery, not exactly-once email: provider keys
reduce replay duplication only within the provider's idempotency window.
The stable provider UUID follows the auth outbox event key across broker republishes.
See [Brevo idempotency documentation](https://developers.brevo.com/docs/heterogenous-versions-batch-emails).
Monitor and investigate every DLQ event. Replay only after fixing the cause and
checking whether the original email credential is still valid; never replay
expired OTP/reset credentials. Provider acceptance does not prove inbox delivery.

## API, privacy and reconnect behavior

Use `VITE_API_URL=https://<gateway-host>/api/v1` on Vercel, and clear the direct
service overrides to route everything through Nginx. The gateway's upstream URLs
are wired from Render's assigned URLs. The application services still validate
JWTs and membership because their public origins remain reachable.

Alternatively configure `VITE_GPS_API_URL`, `VITE_REALTIME_API_URL` and
`VITE_CHAT_API_URL` alongside the existing overrides. The realtime override is
also used for SSE. Set the mobile API base to the gateway origin as appropriate
for its existing environment configuration. Redeploy clients after changing
build-time environment values.

Gateway behavior:

- Uses Render's `PORT`, HTTPS upstreams with verified certificates and dynamic DNS.
- Routes auth, rides, rentals, events, GPS, chat and realtime. Internal APIs are
  blocked. AI, routing/geocoding and media are intentionally not routed because
  they are not deployed by this Blueprint.
- Supports WebSocket upgrade and unbuffered SSE, with a 60-second idle upstream
  timeout. SSE sends a heartbeat every 15 seconds. Mutation retries are disabled.
- Removes caller-supplied internal service and user-identity headers.
- Logs the method and path without query strings or Authorization headers. SSE
  query tokens must also be excluded in external tracing and log integrations.
- Limits request bodies to 1 MiB and concurrent connections to 400. This is a
  safety bound, not an abuse prevention or per-user rate-limit solution.

GPS routes require a valid JWT and accepted membership. `ride_id` is required in
POST bodies or GET queries; `/gps/ride/{id}` uses the path. Nearby responses are
restricted to the requested ride. Do not publish users' coordinates globally.
The GPS consumer commits after Redis storage succeeds, discards telemetry older
than five minutes and prevents older updates from replacing newer positions.

Chat stores messages in PostgreSQL and returns a bounded latest-50 history.
Use `Idempotency-Key` (at most 128 characters) on POST `/chat/messages` and reuse
it when retrying an uncertain result. Reusing it with different content returns
409. Room metadata comes from the ride API, so creating a room no longer depends
on an active Kafka consumer. Messages remain after restart; define your legal
retention/deletion policy before launch rather than silently evicting history.

Realtime delivers current state, not a complete telemetry audit log. A bounded
in-memory Kafka queue coalesces updates during a broker outage; a crash can lose
pending telemetry. The live Redis snapshot is independent and expires after five
minutes. Existing ride history writes remain separate. SSE reconnects receive a
fresh snapshot and membership is rechecked periodically. Tokens expire and
clients must refresh/reconnect. Limits are 256 SSE streams per instance, 64 per
ride and 128 ingest WebSockets. Scale/load-test against actual expected traffic;
these settings are not a throughput SLA.

## Verification and rollout

Run the isolated image smoke suite:

```sh
python3 tests/render/realtime_smoke.py
# Reuse images after a completed build:
python3 tests/render/realtime_smoke.py --skip-build
```

It uses real PostgreSQL, Redis, Kafka, the actual four Go images and the Nginx
image. Test-only membership/email fixtures replace external providers. The
services run with 512 MiB and 0.5 CPU limits. The test verifies chat persistence
and idempotency, GPS authentication, Kafka delivery, process restarts, notification
backlog recovery, upstream TLS verification, gateway routing, CORS, SSE flushing,
WebSocket upgrade and log token exclusion. All test containers are removed on success or failure.
Local testing does not validate provider credentials, public DNS, inbox delivery,
provider quotas or production load.

Before enabling real traffic:

1. Review the paid Blueprint and datastore costs. Configure broker topics and
   credentials, CORS, verified email sender, PostgreSQL extensions and backups.
2. Deploy the applications and worker, then the gateway. Verify each application
   `/health/ready` (or the existing Java `/health`), and gateway `/health`.
   Gateway health proves Nginx is up, not that every dependency is healthy.
3. Complete real registration/OTP, login, chat, ride membership denial, two-client
   live tracking and password reset through the public gateway and Vercel.
4. Restart each process during a test ride. Verify reconnection, retained chat,
   current GPS snapshots and queued email recovery. Confirm logout/expired tokens
   and removed members cannot keep viewing data.
5. Monitor error rate/latency, memory/restarts, broker consumer lag and DLQ count,
   PostgreSQL disk/connections, Redis errors and email bounces. Alert on oldest
   auth outbox age and notification consumer lag; HTTP health alone cannot prove
   background delivery. Set notification latency objectives and budget alerts.
6. Run a restore drill, agree data retention/deletion and abuse controls, and
   load-test before calling the deployed environment production accepted.

The notification worker exposes `/health` for process diagnostics but Render
workers do not use web-service health checks. Consumer lag and process restart
alerts are required. Redis-dependent readiness probes intentionally fail during
Redis outages instead of claiming distributed live delivery is healthy.

## Local validation recorded 14 October 2026

All affected Go suites passed with the race detector. The frontend passed 103
tests and its production build. Auth integration tests and focused email/outbox
tests passed after the expiry and provider replay changes. All five deployment
images built successfully. Two isolated container smoke runs passed restart,
broker backlog, PostgreSQL persistence, TLS proxy, SSE and WebSocket checks.
Observed idle/small-test memory was approximately 3–5 MiB for each Go service
and 11 MiB for Nginx under the 512 MiB / 0.5 CPU limits. These measurements are
not a load test. Live Render/provider acceptance remains outstanding.
