# API performance changes

These changes remove avoidable work while retaining authentication, membership checks,
ride isolation and full GPS coordinate precision. They do not establish a production
latency SLA: GPS acquisition, network latency, sleeping services and external map
providers still affect end-to-end time.

## Live sharing

Previously, a location send waited for both the live broadcast and the ride-service
snapshot write. The tracking provider serialized sends, so a slow history database
held up subsequent live fixes.

The live broadcast now determines the sharing acknowledgement. Each tracking session
has a separate snapshot writer with one request in flight and one newest pending
point. Superseded intermediate snapshots are coalesced; this table stores the latest
point per rider and ride, rather than a journey trail. Stop, logout and ride changes
cancel pending session work.

Fresh high-accuracy GPS fixes are requested without accepting cached positions.
An older initial callback cannot replace a newer watch callback. Stationary heartbeats
request fresh GPS rather than stamping an old position with the current time. The
existing realtime server clock synchronization and live stop tombstones remain in use.

Flyway migration V8 adds `observed_at` to snapshots. An atomic PostgreSQL upsert accepts
only equal or newer observations, preventing concurrent first-write conflicts and
delayed requests from rewinding stored coordinates. Apply migrations before serving
the updated ride service. Legacy clients without a timestamp remain supported using
server receipt time.

## API work removed

| Path | Previous work | Updated work |
| --- | --- | --- |
| Rental owner dashboard | 12 explicit repository queries, with possible lazy listing loads | 5 SQL statements with listing data fetched together |
| Rental owner analytics | 12 repository queries | 2 SQL statements |
| Owner booking list | Booking query plus lazy listing loads | 1 SQL statement |
| Fresh ride membership check | Ride and participant queries | 1 SQL statement, with existing membership states preserved |
| Java authenticated requests | Repeated JWT parsing and signature verification | 1 verification to derive the request principal; auth blacklist checks retained |
| Ride create/update/optimization | External routing and optimization inside database transactions | Provider/CPU work outside transactions, followed by a short atomic write |
| Concurrent identical map-provider requests | Separate upstream calls on a cache miss | One shared in-flight upstream request |
| Event discovery with coordinates | SQL text changes with coordinates, rounded by string formatting | Parameterized full-precision coordinates and radius |
| Standalone Go routing/geocoding | Upstream work could outlive a cancelled client | Request context propagated to Redis and HTTP |

Ride updates and optimization recheck ownership and the ride revision under a write
lock. A concurrent edit returns HTTP 409 instead of being silently overwritten. Ride
creation and its outbox event remain in one database transaction. Booking revenue,
payment and status calculations retain their existing rules.

## Regression evidence

- Real PostgreSQL/PostGIS tests assert SQL counts, owner isolation, revenue totals,
  concurrent GPS writes, coordinate precision, membership states and route-write conflicts.
- JWT tests cover invalid, expired and incorrectly signed tokens, revoked auth sessions,
  and concurrent principals.
- Two-browser sharing tests cover both join orders, incorrect device clocks, failed
  streams, three-second history writes, movement and stopping sharing. Live acknowledgement
  must appear within two seconds after the broadcast is received by the mock server.
- Go tests use the race detector, including cancellation of an in-flight geocoding request.

These are correctness and work-reduction checks, not measured production throughput
or percentile latency. Production p50/p95/p99 measurements are still needed to quantify
the improvement and prioritize further endpoint-specific work.
