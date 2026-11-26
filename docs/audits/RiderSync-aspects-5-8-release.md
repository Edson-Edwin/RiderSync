# RiderSync engineering release review · 26 November 2026

> Archived on 26 November 2026. Scores and deployment statements below describe this audit stage. The [integrated release evidence](../security-and-accessibility.md) records the subsequent fixes, final checks and outstanding field tests.

Scope covers code quality, architecture, data integrity and automated testing in the two working trees. The scores describe the code and the tests listed below. Both trees started with uncommitted changes. The primary checkout was 65 commits behind its local origin/microservices tracking reference at verification. The changes remain local. The earlier 51-finding remediation has its own disposition report.

| Aspect | Before | Re-audit | Basis and remaining limit |
| --- | ---: | ---: | --- |
| Code quality and maintainability | 7.0 | 8.7 | Publication, membership and lifecycle have separate rule owners. Querying and bookmark mutation moved out of the event feed. Lint, formatting and type checks protect the extracted boundaries. The 650-line feed and selective type-check coverage still leave maintenance work. Subsequent change history is needed to measure how many unrelated components a change touches. |
| Architecture | 7.5 | 9.0 | Written owner, timeout, retry and degradation contracts. Compatible event headers, tested Flyway promotion, real older-client upgrade and guarded rollback. Shared-schema operations and synchronous session verification still couple service availability. Direct-service ingress must enforce its own rollback hold. |
| Data integrity and reliability | 7.0 | 9.2 | PostgreSQL and HTTP evidence for four committed writes followed by a lost response. Concurrent requests, changing departure time, transient routing errors, ownership transfer, session revocation, historical drafts, deletion and redelivery are covered. Headerless legacy clients cannot replay an ambiguous ride write safely. Real charge/refund behavior awaits a provider. |
| Automated testing | 8.0 | 9.2 | Full web, Flutter and Java suites, browser interaction, database, broker and deployment fixtures. React warning noise was eliminated in the observed full web runs. Hosted CI, physical OS behavior and real provider delivery require separate evidence. |

The equal-weight average is **9.0/10** when rounded to one decimal place. The first independent review after implementation scored these aspects 8.7, 8.6, 9.0 and 8.8. The second credited the tested header- and query-based rollback guard, complete event and Java suites, actual broker delivery, and automatic browser selection in hybrid CI. The wider product assessment uses a different rubric.

## Persisted results

| Fault or transition | Observed outcome |
| --- | --- |
| Lose a successful ride POST | Confirmed the committed ride and receipt from a second database connection. The client received no response. The original body and key returned the original ride. Chromium also recovered after reload. Both checked-out frontend clients ran against the upgraded club backend. |
| Change, remove or transfer a published ride | Reusing a key for changed input returned 409. Deletion returned 410. A transferred private ride and a revoked account denied replay access. Concurrent retries that encountered an expired departure or routing failure recovered the first transaction's committed result. |
| Lose a booking response | One unpaid booking before and after retry, one booking ID and the original INR 1,000.00 amount. Concurrent reservations and renter-scoped keys were tested separately. |
| Lose an RSVP at the final place | One going attendee, one occupied place, capacity one after replay. The older checkout now returns the recorded active RSVP on retry. PostgreSQL contention tests also submitted 100 simultaneous requests against ten places. |
| Lose a chat send | Exactly one stored message with its original ID and sequence. Conflicting content under a reused key was rejected. |
| Restart or downgrade | Headerless Flutter client from `9bfd36e` published and read a ride against the older club backend. The upgraded backend read that ride and recovered the pre-upgrade draft. The old client still worked on the migrated database after a binary downgrade. The gateway held keyed POSTs during the downgrade. Rolling forward returned the original browser receipt. |
| Delay a notification or reorder GPS | Outboxes retained unacknowledged work. Broker integration confirmed telemetry delivery, and the notification worker drained its backlog after restart against a local provider. GPS/realtime suites exercised stale fixes and revocation. |
| Attempt paid event checkout | A PostgreSQL-backed handler test observed 503 and `checkout_available=false`. Historical ticket amounts were retained. A real charge or refund requires a configured processor. |

## Revision and environment

| Working tree | Git base | Source fingerprint |
| --- | --- | --- |
| `microservices` | `9bfd36e0e3f6e311d834f5e3314c44c4bde9ee81` | `26ac3439c5eb1b37498c897b537d10b38bfbfd19d717617410299358f8e09e71` |
| `feature/club-operations` | `2ba89a9a4a36f3664c3182c122c2db3a738acb39` | `3a13328682e1acf51dc3d618f4f18b42a350b40ca3198d17aa87870afdce5053` |

Local Linux host, isolated Docker networks and PostgreSQL/PostGIS, Kafka and Redis. Browser runs used Chromium and mobile WebKit on Linux. WebKit used an isolated browser library cache. The mobile suites used Flutter's test runner. The database upgrade and rollback used the stock older client networking code, synthetic users and a fixture mailbox. No production credentials or rider data were used.

## Commands and results

Commands run in the named module unless a path begins at the repository root. A test count includes the runner's parameterized or nested test cases. Counts from focused reruns overlap the full suites.

| Check | `microservices` | `feature/club-operations` |
| --- | ---: | ---: |
| Web · `cd frontend && npm test -- --maxWorkers=1 --reporter=dot` | 430 passed, 0 skipped, 0 stderr blocks | 714 passed, 0 skipped, 0 stderr blocks |
| Focused Playwright with fixture APIs · discovery, calendar and agency sign-in | 10 Chromium + 3 WebKit passed | 10 Chromium + 3 WebKit passed |
| Flutter · `cd mobile && flutter test --no-pub --concurrency=1 --reporter expanded` | 170 passed, 1 timezone skip | 293 passed, 1 timezone skip |
| Time-zone rerun · `TZ=America/New_York flutter test --no-pub --concurrency=1 test/event_schedule_test.dart` | 9 passed, 0 skipped | 9 passed, 0 skipped |
| Java · full Auth / Rides / Rentals `verify` | 66 / 101 / 54 passed | 84 / 148 / 66 passed |
| Go · GPS / WebSocket / Notifications / Chat | 35 / 58 / 18 / 30 passed | 38 / 60 / 19 / 26 passed |
| Go · Events | 135 passed with race detection | 177 passed with race detection and PostgreSQL |
| Pipeline selectors and mobile QA tool tests | 23 / 42 passed | 17 / 51 passed |
| Web quality · `npm run lint && npm run typecheck && npm run format:check && npm run build` | Passed | Passed |
| CI syntax, Python smoke syntax, Dart publication formatting, staged/unstaged whitespace | Passed | Passed |
| Hybrid and realtime CI workloads | Both passed, including real Chromium in the hybrid job | Both passed, including real Chromium in the hybrid job |

Java used `mvn -o -B -ntp verify`. The older Auth and Rentals ran on JDK 21. The other Java runs used Java 25 with the project's Java 21 release target. The club service runs used `bash ../ride-service/scripts/with-club-postgres.sh mvn -o -B -ntp verify` to provision the additional native PostgreSQL fixtures. Zero Java test failures or skips in the reported full suites.

Go services used `GOWORK=off GOTOOLCHAIN=local GOPROXY=off go test -json -count=1 -tags=nomsgpack -p 2 -parallel 1 ./...` with the cached Go 1.26.11 toolchain. Both WebSocket full runs skipped the real Kafka test without a broker address. The same test binary then ran with `WS_KAFKA_TEST_BROKER=kafka:29092` on the isolated network and passed. Both full event modules used `-race -p 1`. The club event run received `EVENT_OPS_TEST_DATABASE_URL` from a disposable PostgreSQL fixture, including the paid-checkout and staff-admission tests. The primary module’s original five-second fixture startup limit caused a skip. The revised test fails a required run if PostgreSQL cannot start, and the final complete primary run had zero test skips.

The hybrid fixture limited each of the four application containers to 512 MiB and 0.1 CPU. Both checkouts ran the local hybrid and realtime workloads to completion. The older checkout used isolated image aliases so the two deployments could use their own builds.

The CI selection checks used `python3 -m unittest discover -s scripts/ci -p 'test_*.py'` and the mobile QA checks used the same command with `-s mobile/tool`. Browser assertions distinguish a confirmed network failure from a mocked success. Run `node scripts/browser-publication.cjs <disposable-token-file> <loopback-origin>` in either frontend against a running fixture. The publication path filter and full runs activate Chromium inside the existing hybrid job. Other changes skip that browser installation. The four-journey database assertions and browser check run in `python3 tests/render/smoke.py --hybrid --browser-publication --skip-build` after building the matching hybrid images. The gateway, Kafka and notification deployment checks use `python3 tests/render/realtime_smoke.py --skip-build` with the matching realtime-suite images.

The deployment runs exposed three fixture defects. PostgreSQL's initialization socket briefly accepted local probes before it accepted TCP clients. The synthetic browser origin initially fell outside the Render allowlist. The chat check initially compared a numeric database sequence with its decimal string on the wire. The revised checks use a TCP readiness probe, register the exact loopback browser origin only in the isolated deployment, and compare equivalent sequences. A cold-start HTTP 503 before the authenticated route was ready led to adding a bounded read-only readiness probe. Business writes retain their normal failure behavior.

The project engineering memory contains pending proposal 5 on rechecking a committing intent before returning a time-dependent failure.

The architecture and deployment rules are in the [critical workflow contracts](../critical-workflows.md). The prior [51-finding re-audit](RiderSync-remediation-and-re-audit.md) covers the broader review.

## Still requiring external evidence

| Owner | Evidence to collect |
| --- | --- |
| Release engineering | A hosted CI run on a committed revision, direct-origin ingress configuration and rollout monitoring on the actual hosting platform. The local rehearsal covered the Compose gateway. |
| Mobile QA | Process termination, permissions, background location and reconnect on physical Android and iOS. The test host had no connected device. |
| Integration owners | Actual email or push reaching a device. Signed provider callback replay, refunds and settlement when money movement is enabled. |
| Service maintainers | Change history and another engineer's experience making the next lifecycle or event discovery change. |

## Source fingerprint reproduction

Run this Python code from the checkout to compute the SHA-256 used above. It covers tracked and unignored engineering inputs under the listed paths, including working changes and deleted entries. It excludes runtime output directories ignored by Git.

```python
import hashlib, os, pathlib, subprocess
names = subprocess.check_output(['git','ls-files','-z','--cached','--others','--exclude-standard','--',
    '.github','deploy','frontend','gateway','mobile','scripts','services','tests','docs/critical-workflows.md',
    'docker-compose.yml','docker-bake.ci.hcl','go.work','go.work.sum']).split(b'\0')
h = hashlib.sha256()
for name in sorted(set(filter(None,names))):
    path = pathlib.Path(os.fsdecode(name))
    if path.name.startswith('.attach_pid'): continue
    if path.is_symlink(): value = b'L' + os.readlink(path).encode()
    elif path.is_file(): value = b'F' + hashlib.file_digest(path.open('rb'),'sha256').digest()
    else: value = b'D'
    h.update(name+b'\0'+value+b'\0')
print(h.hexdigest())
```
