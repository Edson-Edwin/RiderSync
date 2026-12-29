# Render + Catalyst + Aiven deployment

For publication retries, schema upgrades and holding writes during rollback, see the [critical workflow contracts](critical-workflows.md).

For dashboard instructions, exact variable tables and deployment checkpoints, see
the [full step-by-step hosting guide](HOSTING_STEP_BY_STEP.md).

**Kafka compatibility:** events pins confluent-kafka-go v2.6.1, which bundles
librdkafka v2.6.1 and meets Aiven's Kafka 4 SCRAM minimum. A regression test checks
the linked library version. Verify real SASL publishing after deployment;
local tests do not validate the credentials configured in Aiven and Render.
See [Aiven's client compatibility note](https://aiven.io/docs/products/kafka/howto/kafka-sasl-auth).

This deployment keeps the Vercel frontend and uses six Render services (auth, rides,
rentals, events, chat, realtime), one Catalyst AppSail GPS HTTP service, and Aiven
PostgreSQL/PostGIS, Valkey and Kafka. The templates prepare resources; they do not
create or pay for them automatically. Provider credentials and actual domains must
be entered before deployment.

## Choose one operating mode

| Mode | Blueprint | Availability |
| --- | --- | --- |
| Demo | `render.hybrid.yaml` | Six free services; cold starts and shared runtime allowance apply |
| Production | `render.hybrid.production.yaml` | Six paid always-on services with two instances each. Review the twelve-instance cost and database budget before applying. |

Do not create both blueprints: they use the same service names. Existing
`render.yaml` and `render.production.yaml` describe the older topology; use the
hybrid files for this deployment. An existing deployment should be changed in place
with a reviewed Blueprint diff. Do not delete a live service until traffic is moved.

Render free services sleep after inactivity and share 750 instance-hours/month.
Six continuously active services would exceed that allowance. Free Aiven tiers
have limited storage, connections, topics and no production SLA. The always-on
Render file alone does not give the databases an SLA. Catalyst student credit
covers eligible Catalyst usage, not Render or Aiven bills; check the account's
expiry, remaining credit and regional availability.

Official limits: [Render free services](https://render.com/docs/free),
[Aiven Kafka free tier](https://aiven.io/docs/products/kafka/free-tier/kafka-free-tier),
[Aiven PostgreSQL free tier](https://aiven.io/docs/products/postgresql/concepts/pg-free-tier),
[Catalyst AppSail execution](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-basics/).

### Prepare a 15-minute tester session

Before handing the website to a tester, run this locally with Python 3 (no packages
or login credentials needed):

```bash
python3 scripts/warmup_services.py
```

Wait for `READY`, then give the tester the frontend URL. The script first wakes
all seven configured backends in parallel, retrying for up to five minutes. Only
after every health check passes does the 15-minute testing window begin. Leave
the terminal running and the computer awake: it sends an anonymous GET every
two minutes to each service's health endpoint. It does not create accounts,
rides, messages, bookings or location updates. Database readiness is checked by
auth/rides/rentals/events/chat, and Redis readiness by realtime/GPS. This is not
a full feature test or a check of external routing, Kafka or email delivery.

```bash
python3 scripts/warmup_services.py --minutes 30   # longer test session
python3 scripts/warmup_services.py --check-only   # wake/verify, then exit
python3 -m unittest discover -s scripts/testing -p 'test_warmup_services.py'
```

`scripts/warmup_services.json` contains the public backend health URLs verified
against the production frontend bundle on 24 October 2026, including the actual
chat origin and Catalyst GPS. Update it if a service moves, or use
`--config /path/to/services.json` with the same format. Custom URLs must point
to an HTTPS health endpoint; loopback HTTP is allowed for local tests. No
credentials belong in that file. These requests bypass caches and reject
redirects, HTML loading pages and unhealthy JSON statuses.

If warm-up fails, the script exits with code 1 and does not announce readiness.
An outage during the window produces a warning, retries after ten seconds and
causes a nonzero final exit even if the service recovers. Ctrl+C stops requests
without stopping the backends. When the window finishes, requests stop
automatically; Render may sleep again after inactivity. This is a bounded demo
aid, consumes normal provider usage, and cannot prevent provider restarts or
suspension. Always-on hosting is still the production solution.

### Ride identity during an Auth outage

The hybrid blueprints select `AUTH_IDENTITY_MODE=database`. Rides uses its existing
PostgreSQL pool to read the current role through Auth's V51 function and checks
the shared Valkey revocation record for the presented token. With separate database
roles, grant the lookup role schema usage and execute permission on
`auth_schema.active_session_identity_v1(uuid)`. Compose uses a separate Auth
database and configures `AUTH_IDENTITY_JDBC_URL` for that lookup. Install the Auth
migration first. The existing HTTP mode remains available for independently
hosted deployments. A database or Valkey outage can still stop authenticated reads.

## 1. Provision Aiven

Choose nearby regions across providers. Create PostgreSQL with PostGIS available,
Valkey, and Kafka. Copy credentials only into the provider's secret/environment
settings or an ignored `.env.hybrid` worksheet copied from `.env.hybrid.example`.
Never paste backend credentials into Vercel `VITE_` variables.

For a **new empty database**, run `deploy/aiven/bootstrap.sql` using a TLS-verified
PostgreSQL connection. Services create their own schemas and run migrations. The hybrid blueprint sets
Hibernate to validate schemas; Flyway owns Java schema changes.
Do not import `DB/init-db.sql` into hosted production. For an existing database,
first take a backup, test its restoration, and review migration history in staging.

Download the PostgreSQL CA from Aiven. Add a Render secret file named
`postgres-ca.pem` to auth, rides, rentals, events and chat. Its container path is
`/etc/secrets/postgres-ca.pem`. Secret-file attachments are per service even when
DB_URL is shared through a Blueprint reference. Use `sslmode=verify-full` and
`sslrootcert=/etc/secrets/postgres-ca.pem` in JDBC and Go connection strings. Encode
special characters in URI usernames/passwords; JDBC credentials use separate
variables. Events and chat reject hosted URLs without full certificate verification.

Use Aiven's actual Valkey port and username. Java uses `REDIS_HOST`, `REDIS_PORT`,
`REDIS_USERNAME`, `REDIS_PASSWORD`, `REDIS_SSL=true`; Go uses a `rediss://` URL.
Check the username before deploying: the Blueprint defaults Java to `default`.
If your Aiven credentials use another username, update that value in all three
Java services. Do not disable certificate verification to resolve connection errors.

Enable Kafka SASL access and use the SASL port, username, password, service CA PEM,
`SASL_SSL` and `SCRAM-SHA-256`. Enter PEM with real newlines in Render, not literal
backslash-n characters. Explicitly create the five topics in `deploy/aiven/topics.json`
with two partitions each and the replication factor supported by your plan:

- `user.created`
- `ride.events`
- `rental.listing.events`
- `rental.booking.events`
- `events.integration`

Telemetry does not use Kafka in this topology. Email uses the auth service's durable
outbox and Brevo HTTPS delivery (`EMAIL_DELIVERY_MODE=direct`); no separate
notification worker or email Kafka topics are needed. Kafka records are delivered
at least once; consumers must deduplicate stable event IDs. Ride events are now
transactionally queued and claimed with a lease before delivery. Acknowledged ride
outbox rows are deleted; monitor pending count and oldest age on all four outboxes.

## 2. Deploy Render

Connect the repository and branch `main`, choose New > Blueprint, and
specify the chosen hybrid YAML path. Review the service list and plan before Apply.
Enter prompted values using `.env.hybrid.example` as the reference. Render generates
`JWT_SECRET` and `INTERNAL_API_TOKEN` on auth; references share them automatically.
Automatic deploys wait for CI checks to pass (`autoDeployTrigger: checksPass`).
All services must use the same JWT signing secret. Preserve it when updating a
Blueprint, otherwise users need to sign in again.

Set `CORS_ORIGINS` to the exact Vercel HTTPS origin, without `/` or `/api/v1`.
Use comma-separated explicit origins for additional allowed sites. Do not use `*`.
Verify your Brevo sender and set `BREVO_API_KEY` and `EMAIL_FROM`. Supply an
OpenRouteService `ROUTING_API_KEY`; the Render rides profile uses hosted road
routing and does not require a GraphHopper server. Check the provider quota before
load testing route optimization.

On a new shared database, install the Auth schema before the first Rides startup
so the Rides migrations can attach their account foreign keys. Verify
`rides_schema.erasure_ready_v1()` before enabling account deletion. For existing
databases, the [erasure rollout](account-erasure.adoc) includes the grant list
and the procedure for missing foreign keys.

Wait for each service's health check. Java startup on very small instances can take
several minutes. Real business requests must pass as well: a process health endpoint
alone does not prove email delivery, broker connectivity, or database permissions.

## 3. Deploy GPS to Catalyst AppSail

Current account status: CI/CD and the Development service are configured, but
Catalyst startup still returns HTTP 503. See the hosting guide’s
[current setup and diagnostics](HOSTING_STEP_BY_STEP.md#current-account-setup-15-october-2026)
before connecting the frontend.

Use the GitHub Actions workflow in
[steps 8–9 of the hosting guide](HOSTING_STEP_BY_STEP.md#8-connect-github-main-to-catalyst-gps-deployment).
**RiderSync CI** tests affected services, then runs **Deploy GPS** in
`.github/workflows/ci.yml` only after **CI Ready** passes. The job builds the exact `main` commit
and uploads its Docker archive directly to Catalyst Development. Configure
the `catalyst-development` environment, `CATALYST_TOKEN` secret and repository
variables listed in the guide, then enable `CATALYST_GPS_ENABLED`. No Docker Hub
account or local Docker build is required. The first upload needs console runtime
configuration and the generated URL before final health verification can pass.

CLI uploads update **Development**. Follow step 9.4 to review billing and promote
the tested revision to Production through the console, then verify the Production
variables and URL before connecting the production frontend. `APP_ENV=production`
does not perform that promotion.
[CLI deployment environments](https://docs.catalyst.zoho.com/en/cli/v1/deploy-resources/introduction/).

The guide covers token creation, GitHub settings, first deployment and console configuration. Keep memory at 512 MB, port at 9000,
and the `/service` entrypoint. The pinned CLI adapter disables Catalyst Authentication so GPS can validate
RiderSync JWTs, and sets 512 MB on each upload. Enter the values from
`deploy/catalyst/.env.example` in the correct AppSail environment. Set
`APP_ENV=production`, `TELEMETRY_MODE=redis`, the same JWT secret as Render auth,
the shared Aiven Valkey URL, frontend CORS origin and rides HTTPS origin.
The service honors `X_ZOHO_CATALYST_LISTEN_PORT` ahead of `PORT`.

No Kafka credentials or PostgreSQL connection are needed here. The service opens
its listening port without a blocking Redis startup ping; requests have a 25-second
application deadline below AppSail's documented 30-second deadline. Check `/health`
and `/health/ready`, then make authenticated reads and repeat after inactivity.

[AppSail configuration](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-configurations/)
and [local archive deployment](https://docs.catalyst.zoho.com/en/serverless/help/appsail/custom-runtimes/deploy-from-cli/).

## 4. Configure Vercel

Set all seven variables from `frontend/.env.example` and rebuild:

| Variable | Public HTTPS origin |
| --- | --- |
| `VITE_AUTH_API_URL` | Render auth |
| `VITE_RIDE_API_URL` | Render rides |
| `VITE_RENTAL_API_URL` | Render rentals |
| `VITE_EVENT_API_URL` | Render events |
| `VITE_CHAT_API_URL` | Render chat |
| `VITE_REALTIME_API_URL` | Render realtime; also used for SSE |
| `VITE_GPS_API_URL` | Catalyst GPS |

No Nginx gateway is required by this web frontend. Mobile clients that assume one
API origin need equivalent per-service routing or a separately deployed gateway.
`VITE_WS_URL` is unused and has been removed from the example.

### Native install links on the homepage

Leave `VITE_ANDROID_INSTALL_URL` and `VITE_IOS_INSTALL_URL` empty until each
platform has a public release. Riders can continue in the browser while
native distribution is unavailable. The Android workflow uploads a temporary
QA artifact signed with the debug key. Keep that artifact internal.

When a release is ready, set its URL in the Vercel build environment or the
environment used by Docker Compose, then rebuild the frontend. Android accepts
the Google Play listing for the app's package ID. If the production package
replaces `com.example.roadsync_mobile`, update the native application ID and
the frontend's accepted Play package together. iOS accepts a public TestFlight
invitation or App Store listing. Open the product link signed out on a
supported phone in India and confirm that the listing names RiderSync and
accepts installs or beta enrollment. If enrollment closes or a release is
withdrawn, clear the variable and rebuild.

Check device requirements against the distributed build when changing either
URL. The current Android build requires Android 7.0 (API 24) or later, and
the QA APK contains only 64-bit ARM code. The iOS project has a deployment
minimum of iOS 15. Installing through TestFlight currently requires iOS 16
or later. [TestFlight compatibility in India](https://apps.apple.com/in/app/testflight/id899247664)

## Tracking and failure behavior

Realtime validates the JWT and calls rides' lightweight membership endpoint. Normal
checks cache a single user's decision for five seconds; SSE rechecks membership
without cache every 15 seconds. Revocation is therefore bounded, not instantaneous.

In `TELEMETRY_MODE=redis`, realtime writes GPS state to Valkey before acknowledging
HTTP ingestion, then publishes live state for SSE/WS viewers. Redis failures return
503 for HTTP or close WS with retry code 1013. Clients should reconnect/retry with
backoff. GPS may sleep or restart without missing a queue: it reads shared state on
the next HTTP request. Sharing-stop tombstones prevent older telemetry from
resurrecting a stopped rider. Nearby reads only examine the authorized ride.

GPS latest state expires after five minutes; realtime positions become offline
after 30 seconds and the latest fix is retained for at most 24 hours. This is intentionally ephemeral location sharing, not a route-history
archive. Chat persists in PostgreSQL. Valkey loss clears live positions until new
updates arrive. Do not promise exactly-once streaming or lossless GPS history.

On free Render, a sleeping rides service can cause membership checks to return 503.
Retry after the service wakes; do not bypass membership checks. Test this user journey
explicitly. Continuous delivery requires the always-on configuration.

## Verification and rollout

Local commands (Docker, Go, Python/PyYAML and Java 21 required):

```sh
python3 scripts/ci/validate-hybrid.py
python3 tests/render/smoke.py --hybrid
python3 tests/render/realtime_smoke.py
(cd services/gps-service && GOWORK=off go test -race ./...)
(cd services/websocket-service && GOWORK=off go test -race ./...)
(cd services/ride-service && mvn test)
```

The hybrid smoke suite builds the seven images, uses isolated real PostgreSQL/PostGIS,
Redis-protocol storage and Kafka, and exercises OTP/login/reset, routing, rental
conflicts, event RSVP, durable chat, actual cross-service JWT/membership, two SSE
viewers, GPS sleep/restart, stopped sharing and storage outage/recovery. Its 100 GPS
reads with ten concurrent workers are a bounded regression check, not a production
user-capacity estimate. Email and routing are local fixtures, so paid API calls and
real messages are not sent. CI runs the suite and Go race tests on relevant changes.

Before real-user launch, perform the following against staging on the actual providers:

1. Check TLS CA validation and database migration permissions, confirm all five topics
   exist, and exercise real OTP delivery and road routing with provider credentials.
2. Test two real users through Vercel, including CORS, invitation acceptance/rejection,
   tracking stop, token expiry, chat retries and logout. Test a 30+ minute stream,
   reconnects and AppSail wakeups. Do not log JWT query strings from SSE URLs.
3. Restore a PostgreSQL backup into a separate database. Set an explicit retention
   policy for messages, published outbox rows and user data before sustained use.
4. Alert on 5xx, memory/restarts, oldest pending outbox age, Kafka storage/lag, Valkey
   memory/evictions, database disk and connections, and Catalyst credit balance.
5. Run realistic load tests in staging, record p95 latency/error rate, and size paid
   plans using that evidence. Each set of six Render instances allows 14 pooled
   PostgreSQL connections (3 each for Auth, Rides, Rentals and Events, and 2 for
   Chat), plus one Chat LISTEN connection. Two sets need room for 30 connections
   in steady state. Budget up to 60 application connections during full overlap,
   plus migration, monitoring and administration headroom. Use a database and
   Valkey plan sized for rollout overlap before enabling the paid blueprint.

The paid realtime setting `WS_MAX_STREAMS_PER_RIDE=128` allows a 100-viewer ride
to reconnect to one surviving replica while it has room. Each replica caps total
streams at 256 across rides. Include other concurrent rides in capacity tests.
The [realtime workload](../tests/load/README.adoc) records upload retries,
end-to-end latency, reconnects and the latest position observed by every peer.

On an existing deployment, deploy the outbox lease migrations and updated
publishers at the current replica count first. Once all legacy publishers exit,
scale the paid services to two. A stopped publisher leaves a lease that expires.
Kafka redelivery after a broker acknowledgement and process failure is possible,
so consumers must continue to use stable event IDs. Keep the additive columns
during rollback and scale down before reintroducing a legacy publisher.

These checks require your deployed URLs/accounts and are not implied by a passing
local suite. Media uploads, AI, and standalone routing/geocoding services are outside
this seven-service topology; do not advertise those optional features until their
storage/providers and frontend configuration are deployed and verified.

For rollback, retain the previous image/tag and environment export in your secret
manager, deploy that image without deleting databases, and check schema backward
compatibility. Never automatically undo database migrations during a code rollback.

## Local verification recorded on 2026-10-15

- Hybrid Docker suite passed across all seven backend images: business flows,
  all four Kafka outboxes, persistent chat, real JWT/membership, two SSE viewers,
  GPS sleep/restart, sharing stop, Valkey outage/recovery and 100 reads with ten workers.
- Existing Kafka-mode realtime Docker suite passed, including notification recovery,
  gateway TLS verification, SSE flush, WS upgrade and CORS.
- GPS, realtime, shared platform and chat Go race tests passed; event hosted-config
  and HTTP middleware tests passed. Chat database persistence was exercised by the
  Docker suites (the standalone Go integration test requires CHAT_TEST_DB_URL).
- All 22 ride Java tests passed, including the new outbox integration tests and the
  three previously disabled privacy tests now backed by isolated PostgreSQL.
- All 104 frontend tests passed; the frontend production build passed. Vite reports
  a large-chunk advisory; bundle splitting is a separate performance improvement.
- Blueprint reference/secret wiring checks and `git diff --check` passed.

These are local test results, not a completed cloud deployment or provider load test.

## Ride waypoint order

Each visit has its own `sequence_order`. A ride may start and finish at the
same place, or revisit a checkpoint. Send each occurrence as a separate
waypoint with a distinct, nonnegative integer position. The ride service sorts
by that position before routing and saves contiguous positions starting at
zero. This also accepts older clients that count from one or leave gaps.

For the V13 rollout, drain older ride writers before running the migration.
Before upgrading, this query identifies routes whose stops shared a position.
The original intended order of tied stops cannot be recovered with certainty.

```sql
SELECT ride_id, sequence_order, count(*) AS visits
FROM rides_schema.waypoints
GROUP BY ride_id, sequence_order
HAVING count(*) > 1
ORDER BY ride_id, sequence_order;
```

V13 preserves the stops and their IDs, orders ties by creation time and then
waypoint ID, and renumbers each route from zero. It updates the revision of
each repaired ride. Leaders of affected rides can review the itinerary on the
map and save corrections to recalculate the route and travel estimate.

## Ride visibility

Deploy the updated ride service before the updated clients. It accepts
`PUBLIC` and `PRIVATE`. An unsupported value, an explicit null, or an empty
string returns HTTP 400 with `field: privacy`. Older clients that omit the
field on creation retain the public default. An update that omits the field
keeps the ride's existing visibility.

Earlier releases stored unsupported choices as `PUBLIC`. Those records are
indistinguishable from rides whose leaders chose public visibility. To
correct an affected ride on the web, open its map, choose **Edit shared ride
route**, set **Visibility** to **Private**, and choose **Save visibility and
route**. The ride leaves public discovery. Existing accepted members keep
access. Changing a private ride to public revokes its old join code.

## Ride departures

Deploy the updated ride service before the updated apps. When publishing a
ride, the apps send `departure_mode` as `SCHEDULED` or `IMMEDIATE`. A scheduled
ride requires a `scheduled_at` timestamp with an offset that is still in the
future when the service saves the ride. Immediate rides omit the timestamp.
Both modes publish a planned ride. The leader uses Start to begin it.

Older clients can send a future timestamp without specifying the mode.
Existing undated rides keep their unspecified departure. A rejected schedule
returns HTTP 400 with the field name so the leader can correct the time and
publish the same route.

## Rental booking pickup details

Deploy the account-erasure update in auth first, then the rental service,
then the web and mobile clients. Rental migrations V13 and V14 add listing
pickup fields, booking snapshots, and status history. The new auth service
also supports the earlier rental schema during rollout.

The listing's rental terms are visible before checkout. Its private pickup
address, contact and instructions are available to its owner and through
authorized booking views. With no address or contact override, new bookings
use the agency's published depot address or contact. Providers should check
both on their fleet listings. A booking keeps the values recorded when it
was made. If pickup arrangements change, the provider should notify
affected renters directly.

The upgrade labels earlier bookings and fills in the bike and agency details
available at migration time. It preserves recorded prices and the last known
status. Older pickup names, private instructions, terms and transition times
may be unavailable. The full booking reference can be used with Support.

## Owner booking finances

Deploy the updated web frontend before the rental service. The new frontend
shows unavailable amounts when an older API omits `financialSummary`.
Older analytics clients may display unknown amounts as zero. This reporting
change requires no database migration.

The owner dashboard and analytics use the same all-time summary in INR.
To reconcile it, open the owner's booking ledger and select all statuses.
Use each reservation's current status and booked price, regardless of when
it was created, picked up or returned.

| Metric | How to reconcile it |
| --- | --- |
| Booked value | Sum the booking totals for confirmed, active and completed reservations. |
| Outstanding amount | From those reservations, sum the totals flagged unpaid, payment pending or payment failed. This is a booking-ledger estimate. |
| Collected payments, refunds, payouts | The rental service has no settlement, manual collection, refund transaction or payout records. The API returns `null` for these amounts. |

A paid or refunded booking flag describes the reservation. It supplies no
transaction amount or date. An owner with an empty ledger sees zero booked
and outstanding value, while cash movements remain unavailable.

## Rental pickup deadlines

New requests need at least 15 minutes before pickup according to the rental
service clock. Return must be strictly later than pickup. The API compares
instants, so a timestamp expressed in India Standard Time has the same cutoff
as its UTC equivalent. Owners can confirm a pending request until the pickup
instant. A late approval returns HTTP 409 and leaves the request pending.
The owner can still decline it.

## Rental booking retries

Before V12 starts taking bookings, drain booking writes on older rental
instances. V11 looks up retry keys globally. V12 allows separate renters to
use the same key and preserves keys on existing reservations.

When a booking response is lost, resend the same `Idempotency-Key`, listing,
pickup, return, and pricing unit. The service returns the original booking,
including its current status, even if the pickup deadline has since passed.
Times are compared as UTC instants at microsecond precision. Changing any of
the four booking details with the original key returns HTTP 409 with
`field: idempotencyKey`. Check My Rentals before sending a new request with
edited details and a fresh key. The earlier booking may already exist.

## Rental listing document review

During the upgrade from rental V10 to V11, drain listing edits on older rental
service instances before the new service starts its migration. Resume listing
edits on the upgraded instances and deploy the updated rental-owner portal.
This keeps edits made during the rollout within the audit.

V11 flags existing listings with any unchecked RC, permit, insurance or PUC
declaration. Earlier partial edits could clear these values. The database stores
only their current state, and listing update events carry no declaration
history. A flag therefore asks for confirmation and may include a listing whose
owner intentionally left a document unchecked. The migration preserves the
declarations, bookings and publication status.

After V11, this read-only query counts the listings and owners awaiting review
in that database. Record the initial count after migration and repeat the query
to follow up on outstanding reviews.

```sql
SELECT count(*) AS listings_awaiting_review,
       count(DISTINCT owner_user_id) AS owners_with_listings_to_review
FROM rental_schema.rental_listings
WHERE document_review_required;
```

Each affected owner sees a notice in their fleet. They can open the listing,
compare all four declarations with their records, and submit the review.
An unchecked document is a valid answer. Saving an unrelated edit keeps the
review open.

## Administrator account deletion

In the shared PostgreSQL deployment, rides migration V10 links participants,
location snapshots and quick statuses to `auth_schema.users` with cascading
foreign keys. It repairs records left by earlier account deletions. Migration
V11 changes the creator foreign key to cascade: deleting an account removes all
rides it created, including completed rides, and their waypoints, memberships,
location snapshots and quick statuses. It also removes creatorless rides left
by earlier deletions. Rides owned by other accounts remain. Standalone rides databases without the
auth schema retain their isolated configuration; cross-service deletion cleanup
requires the shared database topology documented here.

Roll out compatible ride readers first, then deploy rides V10/V11, then deploy auth.
The auth deletion transaction captures the account email, queues an
`account.deleted` outbox event and records the acting administrator before
removing the account. A rollback also rolls back cleanup, audit and the queued
email. The auth API rejects access and refresh credentials for deleted accounts.

With `EMAIL_DELIVERY_MODE=direct`, auth sends the deletion notice through the
existing Brevo HTTPS configuration and retries with the same delivery identity.
An email failure does not undo a committed account deletion. Inspect the admin
notification-failure view for pending failures. Provider acceptance does not
prove inbox delivery. Kafka email mode additionally requires provisioning the
`account.deleted` topic and deploying the updated notification worker.

### Platform deletion and last-known rider positions

Follow the [owner migration and erasure rollout](account-erasure.adoc) before enabling the new coordinator.

Auth V9 adds a durable deletion receipt and account-write guards. Deletion now
runs as one PostgreSQL transaction across the shared platform schemas. Repeating
the same successful admin deletion returns 204 without queuing another email.
Pending/confirmed rental bookings are cancelled with rental outbox events;
completed booking amounts and pseudonymous references remain for history.
Active rentals and unresolved paid event tickets block a new deletion with 409
until resolved. Agencies are anonymised and hidden, their listings become
inactive, and owner contact/profile/photo records are removed. Owned events are
archived as DELETED; participation/bookmarks are removed and free-event waitlist
capacity is reconciled. Authored chat content, reply previews and mentions are
redacted; reactions, recipient records and local clear boundaries are removed.
Messages in a deleted creator's rides are removed. Sessions, reset credentials
and MFA records cascade with the account; obsolete queued auth emails are removed.

A bounded repair worker starts after one minute and checks up to 25 legacy
orphan accounts every ten minutes. A receipt makes repair restart-safe. For an
account already removed by the old implementation, active financial records are
retained, the agency/listings are hidden, and a DISPUTE support case is created
for administrator resolution. Reconciliation never sends a new deletion email
when the former recipient's account is already gone.

The default `account.deletion.required-tables` preflight requires rides, rental,
events and chat tables in this database. A missing component returns 503 without
deleting the account. Do not disable this production check to work around a
separate-database deployment; that topology needs a service-owned deletion
workflow. The empty override is only used by isolated auth test fixtures.

Rollout order: deploy rental V9 (adds `agencies.deleted_at`), updated rides
(tracking roster and profile avatar responses), events 004 and chat; then deploy
auth V9, followed by realtime and frontend. Auth installs guards on existing
tables; service migrations/startup also install them when auth is already ready.
The guards serialize account deletion against in-flight inserts. Preserve
backups and verify the schema versions before enabling deletion in production.

Booking status updates use a conditional database UPDATE; only the winning
concurrent transition writes its outbox event. Losing or outdated transitions
return 409 and must refresh their current status.

Realtime retains the latest accepted fix for at most 24 hours, with the original
timestamp/accuracy. After 30 seconds without updates, the web and native maps show a grey
profile avatar, excludes it from the live count, and identifies it as the last
known location. The `include_offline=true` snapshot option restores these markers
after a reload or instance change. Retained coordinates require a current ride
roster, so removed/deleted members are excluded. Explicit stop-sharing updates
clear coordinates and remove the marker; a newer fix restores live colour.
Server-provided fix age avoids relying on the viewing device's wall clock.
Native backgrounding or GPS loss stops uploads while preserving the last fix;
only an explicit stop-sharing action sends the coordinate-clearing tombstone.

## Isolated India qualification

Generate a reviewable candidate with `python3 scripts/india_candidate.py > /tmp/rs-singapore.yaml` and run `python3 scripts/ci/validate-hybrid.py`. The [generator](../scripts/india_candidate.py) reads the paid template, changes every service name and reference to the trial namespace, and sets Singapore with automatic deploys off. The [Render Blueprint specification](https://render.com/docs/blueprint-spec) describes these fields. Review in an isolated provider project. The generated configuration describes 22 paid instances across nine services, including six realtime replicas. It never applies changes. The existing Frankfurt templates remain independent.

Use dedicated disposable PostgreSQL, Valkey, Kafka, email, GPS, routing and image resources. Never point two trial stacks at the same authoritative ride store. Provision the service-owned database functions before enabling erasure. Complete the trial section of the example worksheet in the provider's secret store. Use the [public image storage guide](../services/media-service/public-images.adoc) for bucket setup, copying legacy images and rollback. Keep private documents out of this bucket. Point web and mobile clients at the trial gateway. Use the gateway for cross-origin AI requests. The AI endpoints calculate heuristics and cannot establish road quality or safety.

Before any launch, repeat on an equivalent isolated Mumbai installation with the same synthetic records, limits, carrier/device matrix and provider placement. Compare first visible peer changes, recovery and whole-stack cost per successfully served rider-hour. Use the [capacity planner](live-scaling.md) with actual startup times. Its output is advisory. The manual candidate pins a count until the controller and regional delivery have been verified. Reserve file descriptor capacity for two sockets per proxied connection plus overhead. Exercise the [route inventory](release-routes.md) and test an unavailable origin separately.

Generate the Mumbai realtime task with `python3 scripts/india_candidate.py --mumbai-realtime > /tmp/rs-mumbai-task.json`. This template covers the realtime container only. [Fargate task sizes](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task_definition_parameters.html) require at least 1 GiB per 0.5 vCPU task, so the container retains a 512 MiB limit inside a 1 GiB task. Account for the full task in regional cost comparisons. Bind the placeholders to an immutable trial image, a trial execution role and dedicated parameter ARNs. Supply the log group, VPC, private connectivity, TLS load balancer with `/health/ready`, six-task trial service and regional Rides, Auth, database and Valkey resources separately. Exercise the normal client and the loss of one task. No provider configuration or account change is made by this command.
