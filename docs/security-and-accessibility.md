# Security, privacy and rider accessibility

## Who can see or change a record?

| Person | Authority enforced by the owner | Check at the boundary |
| --- | --- | --- |
| Rider | Rides gates membership, ride detail, roles and explicit check-ins. Chat checks membership for history and an open event stream. | Remove an accepted member in a second session. Exercise both idle and active streams. |
| Leader or accepted co-leader | Can see the departure board and assign a follow-up to an accepted co-leader or sweep. Role offers need acceptance. Ownership transfer and role revocation belong to the owner. | Check an unaccepted offer, active handover, and the result after revocation. |
| Sweep | Can see the departure board and work an assigned follow-up. Assignment authority stays with the leader and co-leader. | Attempt assignment as the sweep and read the board after losing the role. |
| Invited contact | Family location requires the verified invited account and a live grant. A manual SOS uses a separate expiring, recipient-specific receipt. Anyone holding that receipt can act as its recipient. | Try another family account, expire or stop the grant, and check the SOS receipt after closure. |
| Event organizer | Events limits the register export and staff changes to the organizer. A co-host or check-in volunteer receives the permissions attached to their accepted role. | Exercise role removal at the gate and duplicate scans against one ticket. |
| Rental owner | Rentals checks the listing or booking relationship. Handover photos use the booking's protected evidence endpoint. | Read evidence as owner, renter and unrelated account. |
| Club officer or assigned incident reviewer | Rides authorizes each duty and its expiry. Incident prose goes to the reporter and the eligible assigned reviewer. The reporter can choose an alternate when there is a conflict. | Read as the subject, an unrelated officer and the assigned reviewer. Demote or remove the reviewer and read again. |
| Support reviewer | Auth checks active admin status, case assignment and conflicts. Unassigned queue entries display triage metadata. A general audit query excludes case details. | Compare two reviewers before and after claim. Inspect private-read audit entries and retention. |
| Platform admin | Auth authorizes account administration and erasure. Possession of a platform role alone grants no club-incident read. | Erase a disposable account through the gateway and retry its bearer credential. |

Database runtime privileges and the migration order are documented in [database operations](../DB/README.adoc). Follow the [signing-key procedure](session-keys.md) when rolling signers or retiring an old key. Before a hosted promotion, provision the distinct login and key secrets, run each service's migrations as the deployment owner and apply the runtime grants. Complete these steps before allowing Render to promote the application. The CI smoke runs against a disposable database and cannot provision the production control plane.

## Data lifecycle

- A connected chat stream checks membership on activity and on a 15-second idle timer. A foreground ride pack checks on a 30-second timer. Membership lookup, request timeouts and background suspension affect wall-clock latency. Reconnecting a device permits a fresh authorization check. A device in airplane mode can only use its last saved state.
- Logout clears private client-managed records. A rider who downloads an HTML itinerary controls that independent copy and its deletion. Uploaded ride covers are public to holders of the image URL. Keep sensitive media in the booking evidence flow.
- Private support reads record the reviewer, case and time. Private club incident reads count accesses per reviewer, report and UTC day. Neither read log contains the private narrative. Their hourly cleanup expires entries older than 90 days. Removing a report or club membership also cascades associated club read records.
- An SOS link expires after 24 hours. The hourly cleanup removes incidents more than 24 hours past expiry. A delivery or explicit contact acknowledgment requires evidence of that transition. A last GPS observation and a rider's explicit check-in are separate records.
- Auth's authenticated account export covers the profile, garage, emergency contacts and recent security/support records. Use the support process for a cross-service export. Account deletion has a tracked request and admin confirmation. Check the erasure receipt and revoked session after completion.
- The gateway records method, status, bytes, elapsed time and a request identifier. The source and scheduled image workflows summarize scanner identifiers and affected files. Matching secret values and private request bodies stay out of reports.

## Release verification and outstanding field work

The local release rehearsal used disposable accounts, PostgreSQL/PostGIS, service containers, browser engines and Flutter widget tests. The key-rotation rehearsal exercised Auth and Events through overlap and retirement. The database rehearsal covered separate logins, denied privileges, notice delivery, erasure and retired credentials. The chat regression exercised an open stream before and after removal. Automated browser and Flutter checks cover focus, narrow screens, text scaling, SOS wording, offline state and account switching.

| Outstanding observation | How to collect it | Record |
| --- | --- | --- |
| First-time rider and organizer comprehension | Without coaching, join a ride, find an agreed stop offline, identify viewers, stop sharing and explain an unanswered SOS. | Completions and attempts per task, first point of failure, device, build and chosen settings. |
| Physical Android and iOS accessibility | Use TalkBack or VoiceOver, large text and the system keyboard. Retry with permissions denied, background suspension, battery saver, force-stop, airplane mode and reconnection. | Device/OS, assistive technology, missed announcements, trapped focus, recovery steps and retest. |
| Local route accuracy and battery | Follow the urban, highway, rural and hill routes in the [navigation pilot](navigation-field-pilot.md). A stopped rider or passenger records observations. | Time, battery percentage points, charging/brightness, network bytes, missed turns and fresh-fix delay. |
| Live provider and hosted deployment | On the intended environment, check receipt expiry, provider-confirmed delivery, credential overlap, retirement and erasure with approved test identities. | Revision, provider/environment, timing and sanitized outcome. |

## Evidence recorded on 26 November 2026

The integrated code and configuration revision was `d99cbfafc3b5200f95f2c3733ad0162873a36b3c`. The browser engines ran on Linux, and the database tests used disposable PostgreSQL/PostGIS instances.

| Boundary | Command or fixture | Observed result |
| --- | --- | --- |
| Web client | From `frontend`, run `npm test -- --maxWorkers=2`, then lint, formatting, type checks and the production build. | 720 tests passed across 104 files. |
| Native UI and account storage | From `mobile`, run `TZ=America/New_York flutter test --no-pub --concurrency=1 --reporter expanded`. | 296 passed with zero skips. Static analysis returned zero errors and warnings and 356 informational diagnostics. |
| Browser interactions | Chromium and mobile WebKit using Playwright. Includes SOS keyboard focus, roll call, location and revocation. | 8 Chromium and 6 WebKit journey checks passed. The integrated Chromium ride-sheet, offline pack and SOS selection also passed all 14 checks. |
| Connected chat | Run `go test -tags=nomsgpack -count=1 -run TestOpenChatStreamClosesAfterRevocation .` from the chat service. | A second session removed the rider. Its open stream closed on activity and in 15.01 seconds when idle. |
| Restricted deployments | `tests/render/session_rotation.py`, `tests/render/smoke.py --hybrid --browser-publication` and `tests/render/realtime_smoke.py --skip-build` on isolated images. | Rotation overlap/retirement, account erasure, repeat deletion, persisted chat, broker restart, TLS and privacy assertions passed. Chromium recovered one persisted ride after a lost success response. The local 0.1 CPU/service fixture completed 100 GPS reads with 10 workers and a p95 of 4.599 seconds per read. |
| Service behavior on PostgreSQL/PostGIS | In each Java service run `bash ../ride-service/scripts/with-club-postgres.sh mvn -o -B -ntp verify`. | 88 Auth, 147 Rides and 70 Rentals tests passed with zero skips. The suite includes erasing an attendee after their event organizer was erased. |
| Production images | Run Trivy's vulnerability and secret scanners with HIGH and CRITICAL severities. | The AI image initially had 59 package findings. Updating the runtime and HTTP dependencies cleared them. All 11 AI service tests passed on the rebuilt image. Scans of the source tree and all 13 production application image types reported zero HIGH or CRITICAL vulnerabilities and zero secret matches at those severities, using the database updated on 26 November 2026 at 07:04 UTC. |
| Release orchestration | From the root run `python3 -m unittest discover -s scripts/ci -p 'test_*.py'`; run the mobile tooling suite from `mobile/tool`. | 27 CI tests and 51 mobile tooling tests passed. |

Independent engineering review identified an absent MFA key that allowed startup and CI paths that omitted two database fixtures. A second inspection verified the key validation and CI selections at revision `c97a931`. Field sessions, physical accessibility and hosted rollout are separate evidence requirements.

Use the [mobile QA guide](../mobile/QA.md) to preserve comparable evidence. Reference criteria are [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and [OWASP ASVS](https://asvs.owasp.org/). Field observations and a formal external assessment are outstanding.
