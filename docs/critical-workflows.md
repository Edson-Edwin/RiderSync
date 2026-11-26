# Critical workflow contracts

Use the service that commits the record to decide whether a retry succeeded. A timeout on a client or gateway leaves the outcome of a write unknown.

| Rider action | Data owner and boundary | Failure, ordering and retry contract |
| --- | --- | --- |
| Publish a ride | Ride service, `POST /api/v1/rides`. Ride, organizer membership, waypoints, outbox entry and publication receipt share a PostgreSQL transaction. | Web and Flutter persist one UUID and the original body before sending. A repeat by that creator returns the same ride. Changed content under that key returns 409, deletion returns 410, loss of ownership denies access. Older headerless submissions still work. A headerless client cannot safely resubmit an ambiguous write. |
| Join, leave or check in | Ride service owns participant status, roles and explicit attendance. Chat and live services consult ride membership. | A location fix does not mark attendance. On an unavailable membership check deny access to protected data and retry the read when Rides returns. Query current membership after an ambiguous change. |
| Share a position | GPS accepts fixes, realtime distributes changes, and Rides owns ride membership and the retained group location state. | Order by the observation and sharing state. Preserve a newer stop-sharing decision when an older fix arrives. Revalidate before returning retained coordinates. |
| Send chat or mark read | Chat service owns messages and read cursors. Ride membership authorizes the operation. | Keep the client message identity on send retries. Refresh a read cursor independently of a message send. Merely opening an unread summary must not advance another account's cursor. |
| Reserve a motorcycle | Rental service owns listing availability, booking intent, price snapshot and booking/payment status. | The renter reuses their booking key after an ambiguous response. The database arbitrates overlapping reservations for the same bike. Fetch the booking to reconcile owner acceptance and cancellation. |
| RSVP or obtain a ticket | Events owns capacity, waitlist, attendance and tickets, including the exact `/api/v1/users/me/tickets` gateway route. | Serialize capacity decisions per event and count confirmed riders separately from the waitlist. Reconcile against the user's existing registration. Paid checkout currently returns a provider-unavailable result. |
| Pay or confirm dues | A booking can record an unpaid amount. A treasurer-confirmed club ledger, where enabled, records an officer's confirmation. | No payment processor implements live charge creation, refunds, settlement or webhooks here. Verify ledger and booking state independently from any bank transaction. |
| Notify a rider | The originating service owns its transactional outbox. The notification worker or configured direct mail adapter owns provider submission. The feature release also has an Auth-owned rider inbox. | Retain events on failed broker acknowledgement. Expect redelivery after an ambiguous acknowledgement. Consumers needing one effect must deduplicate by event or notice identity. Email acceptance is a separate step from inbox delivery. |

## Synchronous dependencies and outage behavior

| Caller → dependency | Budget for one attempt | Ownership on failure |
| --- | --- | --- |
| Rides → account directory | 2 s connect, 5 s read | Required account lookup fails when the directory is unavailable. A caller may retry. Optional display enrichment may be omitted where the calling method permits it. |
| Rides → routing provider | 2 s connect, 15 s read for route metrics. Map geometry uses 2 s and 8 s. | Calculate outside the publication write transaction. Return unavailable metrics when the deployment permits it. Strict provider mode rejects the request. Reuse the publication key when retrying. |
| Chat or realtime → membership authority | 15 s HTTP deadline | Fail closed on denial or an unavailable authority. Reauthenticate or recheck membership for access after a disconnect. |
| Rides → current auth session | 1.5 s connect, 3 s read on the session-identity client | Check the current subject and role before authenticated ride operations. An unavailable authority stops the protected request. Deploy the Auth endpoint before this Ride release. |
| Java outbox → Kafka | Up to 5 s awaiting acknowledgement per send | The relay owns redelivery. Leave the row pending if the broker does not acknowledge. |
| Notification worker → HTTPS email | 15 s HTTP deadline, up to three attempts in the worker with backoff | Keep the same delivery identity during replay. After three unsuccessful worker attempts, delivery moves to the notification dead-letter queue. Delivering it later requires replay. Ride publication can commit while notification delivery is pending. |

## Database topology and versioning

HTTP clients use the additive `/api/v1` surface. Accept older requests without the publication header and tolerate unknown additive response fields. The Auth, Rides, Rentals and Events Kafka outbox producers add ASCII `SchemaVersion=1` and a stable `EventID` header. The topic, partition key and existing payload remain compatible with consumers already deployed. A legacy message without the version header follows its original topic contract. For an incompatible change, introduce a separate versioned topic or endpoint, deploy a dual reader, drain the old transport, then retire it.

Each service owns its migrations. Shared PostgreSQL schemas still couple releases in deployments that use account erasure across schemas or relay notices directly from another schema. In the club release, Auth's `PlatformAccountDeletion` coordinates cleanup in a transaction and checks that its required service tables exist. The shared-db notice consumer reads the enabled producers' operational outboxes. The Kafka deployment transfers the same business event over the broker. Ride drafts, event trips and push-device registration check account activity directly when the Auth schema is present. Chat installs database guards on sender, recipient and reaction records when Auth provides the guard function. These dependencies affect migration order and database permissions. Auth's HTTP session check also protects separate-database deployments. Keep the source services and inbox consumer on the same notice transport during rollout.

| Additional club-release dependency | One-attempt budget | When unavailable |
| --- | --- | --- |
| Rides → garage identities or event trip source | 2 s connect, 4 s read | Reconcile the selected garage record or source event before recording the dependent action. |
| Rides → voice service | 2 s connect, 3 s read | A voice operation can fail while the persisted ride remains available. |
| Rentals → Auth session identity | 1.5 s connect, 3 s read | A protected booking request needs a current session. Reuse the booking key if the first result was ambiguous. |
| Event service → Auth session identity | 2 s total HTTP timeout | Reject or defer a protected event write when Auth denies the session or cannot confirm it. |

Verify schema placement, grants, configured transport and the enabled service set before changing database topology.

## Deployment and rollback

1. Deploy Auth's current-session endpoint, then apply the additive Ride migrations with a compatible backend. Keep the receipt table on rollback. The club upgrade also migrates historical draft publications. Those older rows lack a payload fingerprint. Their original matching draft revision can bind the first replay body once.
2. Start accepting keyed client traffic only when every replica serving that traffic understands the key. During a rolling upgrade or downgrade to an older server, hold keyed writes or direct them exclusively to compatible replicas. A replica that ignores the header can create a duplicate.
3. Keep the gateway that supports the hold in place throughout rollback. For Compose, add `-f deploy/compose.hold-ride-publication.yaml` after the usual Compose files and run `up -d --no-deps gateway`. The gateway should return 503 for both header-based publications and older query-based draft retries. Verify a normal legacy read. Drain in-flight requests before switching Ride replicas. The Compose gateway resolves upstream addresses when it loads its configuration. After replacing the ride container, run `docker compose exec -T gateway nginx -s reload` with the same project and Compose file arguments. Read a known authenticated ride through the gateway to verify the new upstream. For the hosted Nginx image the same rule can be mounted at `/etc/nginx/ridersync-release/hold-publication.map`. In direct-service deployments, configure the equivalent ingress rule on the ride origin or keep that origin pinned to a compatible backend. A gateway rule only covers traffic that traverses it.
4. Bring up receipt-capable replicas on the existing database, reload Nginx again and read a pre-upgrade ride. Check every client ingress and replica before releasing the hold. Remove the hold by recreating the gateway with its usual files. Retry the saved request and verify one receipt and one ride. Roll clients back separately.
5. When promoting the club release onto a database that ran the microservices history through V50, the club branch's intervening V19–V49 migrations also need to run. On the first club-service startup for that database, enable `SPRING_FLYWAY_OUT_OF_ORDER=true` for the missing lower versions. Restore the default after migration. Review schema history after the migration.

## Verification responsibilities

| Evidence | Smallest discriminating check | Release owner |
| --- | --- | --- |
| Ride and client retry | Client tests persist before POST and replay the same bytes. `python3 tests/render/smoke.py` suppresses a committed response and counts the ride and receipt on PostgreSQL before and after retry. | Ride and client maintainers |
| Upgrade, stale writes and contention | PostgreSQL migration and HTTP publication tests, rental `BookingRetryIntegrationTest` and `ConcurrencyIntegrationTest`, Events `TestRSVPConcurrency`. Exercise old client reads through the gateway. | Service and release maintainers |
| Privacy and recovery | Two accounts, membership revocation, notification replay and out-of-order location tests. Run the related chat, GPS, auth and realtime suites. | Owning service maintainers |
| Browser and OS | Browser interaction tests exercise navigation, errors, and recovery. Verify process termination, airplane mode, background GPS, permissions and low-power behavior on physical Android and iOS devices. | Mobile QA |
| External delivery and money | Verify provider callbacks, refunds and settlement only when a processor is integrated. Verify real mail/push receipt separately from synthetic provider acceptance. | Payments and notification integration owners |

The [ride publication contract and migration procedure](../services/ride-service/publication.adoc) names the database tests and details replay after deletion. See [hybrid deployment](HYBRID_DEPLOYMENT.md) for host-specific routes and operating constraints.
