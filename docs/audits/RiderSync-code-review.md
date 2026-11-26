# RiderSync engineering review

> Archived on 26 November 2026. Scores and deployment statements below describe this audit stage. The [integrated release evidence](../security-and-accessibility.md) records the subsequent fixes, final checks and outstanding field tests. Source links identify the reviewed revision where available. Line labels from uncommitted working copies refer to the original local review.

**The engineering score is 6.5/10.** The strongest work is in transactional booking and ledger writes, server-side permissions, and realistic integration tests. The biggest deductions come from account isolation during retries, inconsistent session revocation, personal-data retention and a handover that can lose an unresolved rider. This is an engineering assessment of the reviewed code, separate from the earlier product rating.

## Scope and confidence

The feature baseline is `feature/club-operations` at `2ba89a9`. The working comparison is `microservices` at `9bfd36e` plus local edits and visible untracked files on 26 November 2026. Both were reviewed locally on Linux. Findings link to the feature snapshot unless the reference says “working”. A feature reference establishes the finding there. It does not imply the working version is fixed. Worktree links reflect the current contents of those paths if changed later.

| Snapshot | Inventory entries | Readable files screened | Coverage |
|---|---:|---:|---|
| Feature | 1,603 | 1,490 | All Git-tracked paths, including configuration, tests and documentation |
| Working | 1,630 | 1,120 | 1,185 tracked entries and 445 additional visible files, including 15 tracked paths currently deleted |

The inventory distinguishes syntax parsing, text screening, deleted paths and metadata-only coverage. Language-aware checks covered Java, Go, JS/TS, Dart, Python, XML, YAML, JSON and shell. Engineers traced selected high-impact flows through callers, persistence and tests. Binary assets, generated reports, historical logs and sensitive material were classified without reviewing their contents. Ignored caches, dependencies, local secrets, other temporary worktrees and this report’s own output are outside the inventory. Counts across the two snapshots overlap. A parser pass establishes syntax only. A service test pass establishes only the scenarios it executed. This review cannot certify that every defect was found.


[Open the complete file inventory](file-coverage.tsv)

## Scorecard

| Dimension | Weight | Score | Basis |
|---|---:|---:|---|
| Correctness and recovery | 30% | 6.0 | Durable writes and explicit retries in several features, with reproduced handover and route-order failures and a stranded-expense case |
| Privacy and account isolation | 25% | 5.5 | Scoped club reads, role expiry and location consent are strengths. Session switches, revocation and retained sensitive data need work |
| Tests and verification | 20% | 8.0 | Real database coverage, browser and native suites, but green builds coexist with optional skips and outdated integration/load fixtures |
| Performance and scalability | 15% | 6.5 | Bounded paths and useful caches coexist with unbounded history reads, polling and fan-out |
| Maintainability and operations | 10% | 7.5 | Recognizable service boundaries and tests. Topology drift, misleading health signals and oversized modules make diagnosis harder |

The weighted result is 6.5. A higher score would require verified fixes, measured performance at a representative workload and repeatable checks across the supported deployments. No throughput, hosted CI savings or production failure frequency was inferred from a static scan.

## Service coverage

| Owner | Main review paths | Finding IDs |
|---|---|---|
| Auth | Session lifecycle, erasure, email outbox, admin health and listing | H4–H6, C17, C23, O6 |
| Rides and clubs | Departure and roll call, duties, audit, private incidents, buddy and route reuse, expense finalization, matrix calculation | H1, H4, C1–C4, O1, O5 |
| Rentals | Booking retries, owner filters, pickups, utilization and session checks | H4, C14–C16, O6 |
| Events | Ticket retrieval, capacity transactions and Kafka publishing | C12, O6 |
| Chat | Message retries, mentions, read snapshots and storage selection | C10–C11, C22 |
| GPS | Active riders, stale members and ordering after a stop | C20, O4 |
| WebSocket / realtime | Stream authorization, refresh and viewer fan-out | O3, Q1 |
| Shared Go platform | Position writes, group-set expiry and location grants | C20, O4 |
| Routing | External providers, Redis options, readiness, health probes and metrics | H8, C21, O7 |
| Media | Upload processing, public file delivery and metadata | H7 |
| Notifications | Delivery failure payloads, retries and SMTP timeouts | H6, C13 |
| AI | Waypoint ordering, highway preference and safety-score input validation | C18–C19 |
| Web | Session-bound requests, tabs, idle polling, unread summaries, lint and club workflows | H2, C5, C10, O2, O5, Q6 |
| Flutter | Photo lifecycle, role-history paging, chat delivery, dialog privacy, polling and distribution | H3, C6–C9, Q5, Q9, Q11 |
| Deployment, CI and test tooling | Compose, gateway, hosted manifests, fixture coverage, generated binaries and runner selection | H5, H8, C22, O8–O9, Q1–Q4, Q7–Q8, Q10 |

## Recommended sequence

1. **Release blockers.** Reconcile active-ride removal across both leader views. Fence requests and uploads to the initiating account, then align service-side revocation. Fix sensitive data retention and image handling, and keep the older HTTP routing behavior out of releases.
2. **Recovery and ownership.** Make account deletion work in each supported topology. Define what happens to open expenses, audit history and incident identities when a member leaves or deletes their account. Remove the event outbox’s ability to stall unrelated aggregates.
3. **Performance.** Measure request counts, bytes, query plans and p95 at documented data volumes. Begin with the cold routing matrix, idle chat polling, growing private histories and live viewer fan-out. Keep membership and revocation checks in the acceptance criteria.
4. **Verification.** Add regression scenarios to the relevant CI lanes, record skipped checks, and run staging and physical-device checks for claims that local fixtures cannot establish.

## Findings

Each entry gives the observed condition, its impact, a proposed change and a regression check. Performance figures labeled as arithmetic are derived from the code. The priority of a particular fix also depends on which clients and deployments the team operates.


## Fix before a wider release


### H1 · Departure handover loses an outstanding rider

On the feature branch, removing an unconfirmed participant from an active ride removes the open task and hides the rider from the departure board. Roll call deliberately retains the outstanding rider. A disposable database confirmed the discrepancy.

**Change and verification.** Retain an outstanding item for current leaders until explicit reconciliation. Redact the old note if necessary. Test removal of the subject separately from removal or demotion of the assignee.

[V40__club_departure_links_and_handover.sql L26](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/resources/db/migration/V40__club_departure_links_and_handover.sql#L26) · [V15__ride_roll_call.sql L35](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/resources/db/migration/V15__ride_roll_call.sql#L35) · [DepartureBoardService.java L46](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/DepartureBoardService.java#L46)


### H2 · Web retries can cross an account switch

Account binding is optional on the feature branch. An old request receiving a 401 may be retried with the newly signed-in account. Transient failures can also replay otherwise retryable requests. Ordinary callers include ride creation and club mutations. This pattern is present in both snapshots.

**Change and verification.** Capture a stable account generation when a request starts. Check it before retries, refreshes and result delivery. Verify an account switch while a write is pending produces zero sends under the new identity.

[api.js L78](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/api.js#L78) · [api.js L121](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/api.js#L121) · [ClubDutyPanel.jsx L25](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/components/clubs/ClubDutyPanel.jsx#L25) · [api.js L106 · working](https://github.com/Edson-Edwin/RiderSync/blob/9bfd36e0e3f6e311d834f5e3314c44c4bde9ee81/frontend/src/api.js)


### H3 · Native photo uploads can outlive the account that selected them

The picker/upload implementation reads credentials at send or retry time and lacks the account binding used by the common native API client. The subsequent profile update checks widget lifetime. A photo belongs to its originating account across all these steps.

**Change and verification.** Bind the picker, upload, refresh and avatar update to the same session. Test delayed selection and delayed delivery followed by a switch of account.

[media_service.dart L25](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/services/media_service.dart#L25) · [profile_screen.dart L84](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/profile_screen.dart#L84) · [api_client.dart L99](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/core/network/api_client.dart#L99)


### H4 · Logout enforcement differs between backend services

Auth records logout and consults revocation or account state. The Ride and Rental request filters validate signed claims without equivalent revocation checks. The effect depends on whether a particular operation separately rechecks the account.

**Change and verification.** Define the permitted revocation delay, apply consistent enforcement across services and verify a protected operation per service after logout and disablement.

[AuthService.java L357](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/AuthService.java#L357) · [JwtAuthenticationFilter.java L50](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/security/JwtAuthenticationFilter.java#L50) · [JwtAuthenticationFilter.java L35](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/security/JwtAuthenticationFilter.java#L35) · [JwtAuthenticationFilter.java L32](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/java/com/ridersync/rental/security/JwtAuthenticationFilter.java#L32)


### H5 · Account deletion and stock Compose disagree about database ownership

Auth requires tables from rides, rentals, events and chat to be visible on its own SQL connection. Compose creates separate databases and connects Auth to auth_db. The default cleanup precondition therefore fails for this topology. Hosted shared-schema behavior must be assessed separately.

**Change and verification.** Support deletion across the service-owned stores, or align the documented Compose topology with the supported transaction boundary. Exercise deletion on a fresh Compose deployment and verify the outcome in each data owner.

[PlatformAccountDeletion.java L18](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/PlatformAccountDeletion.java#L18) · [PlatformAccountDeletion.java L49](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/PlatformAccountDeletion.java#L49) · [docker-compose.yml L103](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/docker-compose.yml#L103) · [init-schemas.sql L2](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/DB/init-schemas.sql#L2)


### H6 · Account-delivery secrets persist in operational records

Auth stores the delivery payload before sending a verification or reset email and keeps that payload after acknowledgement. In the notification worker, a failed message can also copy the original envelope into the dead-letter topic. These are two distinct retention paths.

**Change and verification.** Redact sensitive fields once delivery succeeds. Keep diagnostics and an event reference on dead letter, define limited retention for pending items, and test retries and both terminal outcomes with synthetic values.

[AuthService.java L89](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/AuthService.java#L89) · [OutboxEventProcessor.java L64](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/OutboxEventProcessor.java#L64) · [main.go L138](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/notification-service/main.go#L138)


### H7 · Publicly served images preserve embedded photo metadata

The media server verifies the image and then copies the original bytes into the publicly addressable file. Metadata can travel with the image, including location or device fields when present. Client-side processing varies by client and format.

**Change and verification.** Strip identifying metadata on the server, preserve intended orientation and enforce decoded-image limits. Inspect the served output of a synthetic tagged image for every supported format.

[main.go L123](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/media-service/main.go#L123) · [main.go L151](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/media-service/main.go#L151) · [uploadImage.js L9](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/lib/uploadImage.js#L9)


### H8 · Working checkout sends route waypoints to its configured public router over HTTP

The older working implementation uses a plaintext OSRM origin for requests containing waypoints. The feature branch already uses HTTPS. This matters when choosing which changes to merge or deploy.

**Change and verification.** Carry the HTTPS change forward, require TLS for an external provider, and assert the configured scheme in the deployment check.

[main.go L32 · working](https://github.com/Edson-Edwin/RiderSync/blob/9bfd36e0e3f6e311d834f5e3314c44c4bde9ee81/services/routing-service/main.go) · [main.go L33](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L33)


## Correctness, privacy and recovery


### C1 · An open shared expense can lose its only closer

On the feature branch, closing requires an eligible trip member who is also the original proposer. Loss of trip access prevents that actor from finishing. Club membership deletion can additionally null the creator. Other participants have no transfer or cancellation action.

**Change and verification.** Define an audited transfer or cancellation when the proposer leaves. Test club departure and trip removal separately, preserving frozen shares and individual consent.

[ClubLedgerService.java L126](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubLedgerService.java#L126) · [ClubLedgerService.java L153](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubLedgerService.java#L153) · [V45__club_ledger.sql L23](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/resources/db/migration/V45__club_ledger.sql#L23)


### C2 · Officer audit history loses identity after ordinary club departure

The audit records role changes, but deleting club membership also nulls audit references. Later officer views can say “Former member” for both parties even when only the club membership ended.

**Change and verification.** Preserve the identity needed for officer review across ordinary departure. Handle actual account erasure separately. Test the history after each event.

[ClubService.java L178](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubService.java#L178) · [V42__limited_club_duties.sql L16](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/resources/db/migration/V42__limited_club_duties.sql#L16) · [ClubDutyService.java L45](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubDutyService.java#L45)


### C3 · An incident subject identifier has no account-erasure rule

The report subject is stored as a plain UUID. Reporter and reviewer have explicit membership cleanup semantics. A report about a deleted user can keep a structured reference to them. Retention of the report itself is a separate product decision.

**Change and verification.** Define the subject retention policy, anonymize or otherwise handle the structured reference at the chosen boundary, and test erasure of each of the three roles.

[V44__private_club_incidents.sql L5](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/resources/db/migration/V44__private_club_incidents.sql#L5) · [PlatformAccountDeletion.java L87](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/PlatformAccountDeletion.java#L87)


### C4 · Identity lookup outages can look like membership denials

In split-database mode the ride service requests profile information from Auth. The client turns upstream failures into an empty result and club code interprets that as lack of a verified identity.

**Change and verification.** Distinguish a verified rejection from an unavailable identity provider. Preserve fail-closed access and surface a retryable service error for temporary failures.

[AuthServiceClient.java L68](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/client/AuthServiceClient.java#L68) · [ClubService.java L359](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubService.java#L359)


### C5 · A browser tab can retain old session state after logout in another tab

Tokens are cached in memory and the auth provider observes same-window logout events. An already-open second tab can continue presenting old private data until another event clears it.

**Change and verification.** Propagate session changes across tabs, clear private query caches immediately, and verify with two pages in the same browser profile.

[api.js L47](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/api.js#L47) · [AuthContext.jsx L43](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/context/AuthContext.jsx#L43)


### C6 · A private mobile picker can remain open after club access is revoked

Club tools remove data from the underlying page after refresh fails. An open root dialog has its own captured roster and listens for app or account changes, which leaves a previously opened picker visible on membership revocation.

**Change and verification.** Dismiss or invalidate permission-scoped dialogs on a definitive access denial. Verify that an open reviewer picker drops its names and actions.

[tool_page.dart L82](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/club_tools/tool_page.dart#L82) · [tool_page.dart L181](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/club_tools/tool_page.dart#L181) · [tool_page.dart L246](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/club_tools/tool_page.dart#L246)


### C7 · Malformed successful HTTP responses can discard native chat drafts

The native transport converts a decoding error to null and returns it for a 2xx response. The chat composer treats a completed call as delivery and clears its draft and retry key.

**Change and verification.** Treat nonempty malformed/unexpected content as a protocol error. Preserve valid empty 204 responses. Test an HTML fallback response while sending a message.

[api_client.dart L68](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/core/network/api_client.dart#L68) · [discussion_tab.dart L185](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/ride_details_tabs/discussion_tab.dart#L185)


### C8 · Delayed mobile polling can indefinitely hide a result

A 15-second timer can start another club load while one is in flight. Each new generation supersedes earlier results. A covered page also continues its polling work. Repeated 20-second loads can therefore finish without updating the screen.

**Change and verification.** Adopt the single-flight and route-visibility checks already used by ride details. Test slow responses, navigation to a child route, revocation and return to foreground.

[tool_page.dart L47](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/club_tools/tool_page.dart#L47) · [tool_page.dart L72](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/club_tools/tool_page.dart#L72) · [ride_details_screen.dart L52](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/ride_details_screen.dart#L52)


### C9 · Native officers cannot page backward through long role histories

The server limits an audit page to 50 records. Web provides a cursor control. The mobile duties screen fetches the first page only.

**Change and verification.** Expose the server cursor on mobile and test 51 changes with no missing or repeated entries.

[ClubDutyService.java L50](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubDutyService.java#L50) · [duties_routes.dart L26](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/club_tools/duties_routes.dart#L26) · [ClubDutyPanel.jsx L58](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/components/clubs/ClubDutyPanel.jsx#L58)


### C10 · Working unread summaries drop explicit calendar dates

The live Go snapshot supplies a timestamp and no IANA timezone. The parser and verifier demand a timezone before even accepting a literal ISO date. A server-shaped fixture returned null for an explicit date. This feature is unique to the working checkout.

**Change and verification.** Validate absolute dates directly. Require an appropriate zone for relative language. Exercise the Go response shape through the UI, parser and independent verifier.

[unread_snapshot.go L17 · working](https://github.com/Edson-Edwin/RiderSync/blob/662e750915f39e05c26eed17a8df04e092638b3a/services/chat-service/unread_snapshot.go) · [UnreadSummary.jsx L26 · working](https://github.com/Edson-Edwin/RiderSync/blob/662e750915f39e05c26eed17a8df04e092638b3a/frontend/src/components/rides/UnreadSummary.jsx) · [engine.mjs L29 · working](https://github.com/Edson-Edwin/RiderSync/blob/662e750915f39e05c26eed17a8df04e092638b3a/frontend/src/lib/unread/engine.mjs) · [verifier.mjs L18 · working](https://github.com/Edson-Edwin/RiderSync/blob/662e750915f39e05c26eed17a8df04e092638b3a/frontend/src/lib/unread/verifier.mjs)


### C11 · A successful chat send can fail on an identical later retry

The server validates mentions and reply targets before returning an already committed result. A roster or history change between delivery and retry can turn an accepted send into a client-visible error.

**Change and verification.** Authorize the current sender. For an existing sender/room/key, compare canonical original inputs and return its stored result. Validate current mention and reply targets for new sends.

[chat_handlers.go L148](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/chat-service/chat_handlers.go#L148) · [chat_handlers.go L168](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/chat-service/chat_handlers.go#L168) · [chat_features.go L41](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/chat-service/chat_features.go#L41)


### C12 · The earliest failed event can block the event outbox

The publisher reads the first 50 unpublished events and returns on the first failed send. A persistently rejected event can stall later events. Multiple workers can also select the same rows.

**Change and verification.** Use bounded claims, retry scheduling and isolated terminal failures while preserving required per-aggregate ordering. Verify progress for a different aggregate and idempotent handling with two workers.

[outbox_publisher.go L85](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/event-service/internal/infrastructure/kafka/outbox_publisher.go#L85) · [outbox_publisher.go L143](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/event-service/internal/infrastructure/kafka/outbox_publisher.go#L143)


### C13 · Notification email delivery can stall the consumer

The SMTP path uses a call without a delivery deadline. A stalled peer can hold up the serial worker and later notifications.

**Change and verification.** Apply dial and I/O deadlines with cancellation. Verify graceful shutdown and progress after a stalled local SMTP fixture.

[main.go L263](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/notification-service/main.go#L263)


### C14 · Rental booking filters combine incorrectly

The owner query selects the status branch when a listing and a status are supplied together. A filtered view can include bookings from the owner’s other listings.

**Change and verification.** Apply both predicates in the repository query and test two listings owned by the same account with bookings of the same status.

[RentalOwnerService.java L195](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/java/com/ridersync/rental/service/RentalOwnerService.java#L195) · [RentalOwnerController.java L50](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/java/com/ridersync/rental/controller/RentalOwnerController.java#L50)


### C15 · The owner dashboard can omit the next pickup

Recent booking creation order is used to pick upcoming actions. An earlier-created booking with the nearest pickup can fall outside that window.

**Change and verification.** Select eligible upcoming pickups by pickup time and add a stable tie-breaker. Test one near pickup and five later pickups created more recently.

[RentalOwnerService.java L122](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/java/com/ridersync/rental/service/RentalOwnerService.java#L122)


### C16 · Fleet utilization counts listing aliases as physical bikes

The owner dashboard uses listing count as the fleet denominator. Other rental code distinguishes multiple listings of one physical vehicle. The dashboard can understate utilization for such owners.

**Change and verification.** Use the fleet identity and compatible booking numerator, or explicitly present listing utilization. Test one bike advertised twice and booked once.

[RentalOwnerService.java L102](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/java/com/ridersync/rental/service/RentalOwnerService.java#L102) · [RentalTripSearch.java L46](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/java/com/ridersync/rental/service/RentalTripSearch.java#L46)


### C17 · Admin health can report a failing service as up

The health aggregator classifies HTTP 5xx responses as UP and performs sequential probes through a client with no explicit timeouts. A broken dependency can produce a healthy dashboard or a very slow request.

**Change and verification.** Probe configured readiness endpoints with per-service and total deadlines. Distinguish unavailable, degraded and healthy responses. Test 503, timeout and success in one request.

[AdminAnalyticsService.java L21](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/AdminAnalyticsService.java#L21) · [AdminAnalyticsService.java L47](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/AdminAnalyticsService.java#L47)


### C18 · Route optimization changes the user’s start and finish

The AI endpoint sorts all waypoints by coordinate, ignores the highway preference and describes a traffic-aware recommendation. With three synthetic named stops, the returned order was Finish, Stop, Start for both highway settings.

**Change and verification.** Preserve fixed endpoints and implement supported routing preferences, or remove unsupported claims/options. Assert endpoint order and preference handling in the existing tests.

[main.py L41](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ai-service/main.py#L41) · [test_ai_service.py L25](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ai-service/test_ai_service.py#L25)


### C19 · Negative event counts can improve a safety score

The AI request accepts negative braking and acceleration counts. A synthetic input with identical speeds scored 75 for zero braking events and 83 for minus two. The rule is a heuristic.

**Change and verification.** Validate nonnegative inputs and coherent speed ranges, test boundaries, and label the score as a heuristic wherever exposed.

[main.py L23](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ai-service/main.py#L23) · [main.py L64](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ai-service/main.py#L64)


### C20 · GPS tie-breaking differs between memory and Redis

An equal-time live update after a stop can be accepted by the memory path while the Redis update logic preserves the stop. Switching storage mode can therefore change the reported rider state.

**Change and verification.** Use the same tie-break rule in both stores, especially for stop versus location. Replay identical inputs against both implementations.

[main.go L146](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/gps-service/main.go#L146) · [gps.go L61](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/platform/gps.go#L61)


### C21 · Routing configuration and readiness do not match request behavior

The routing service uses fixed public routing/geocoding origins. Compose supplies a GraphHopper variable it does not read, and the service uses a Redis URL as a host address instead of parsing URI options. Its health tracks OSRM while Redis failure can reject normal requests.

**Change and verification.** Separate provider and limiter configuration, reuse the shared Redis URL parser, and check readiness against the actual request dependencies. Test a custom provider and unavailable Redis independently.

[main.go L33](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L33) · [main.go L71](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L71) · [main.go L138](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L138) · [main.go L249](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L249) · [docker-compose.yml L188](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/docker-compose.yml#L188)


### C22 · Compose chat is ephemeral by default

The stock Compose chat service does not receive its database URL. Its startup selects in-memory storage outside hosted mode, so restarting the service discards local chat history.

**Change and verification.** Provide a persistent local configuration for testing history, or explicitly expose ephemeral mode. Verify send, restart, read and receipt persistence.

[docker-compose.yml L301](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/docker-compose.yml#L301) · [main.go L73](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/chat-service/main.go#L73)


### C23 · Registration events are logged with unnecessary personal fields

The ride consumer logs the complete user-created event and reports profile synchronization even though the listener does not persist a projection. The producer includes contact or identity fields.

**Change and verification.** Log the event identifier, outcome and required operational metadata. Implement or remove the claimed synchronization. Verify a synthetic account’s personal fields stay out of captured logs.

[UserEventConsumer.java L17](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/UserEventConsumer.java#L17) · [AuthService.java L140](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/AuthService.java#L140)


## Optimization and observability


### O1 · Bound local route-matrix fan-out

The cold, non-hosted path schedules one directed lookup per pair. At 25 stops that is 600 pair lookups before accounting for cache hits. The hosted matrix path already batches. This is a request-count bound, not measured latency.

**Change and verification.** Batch provider requests where possible, pipeline cache reads and cap work per request. Measure cold/warm p50 and p95, upstream call count and queue wait for 5, 15 and 25 stops.

[GraphHopperMatrixService.java L37](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/GraphHopperMatrixService.java#L37) · [GraphHopperMatrixService.java L44](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/GraphHopperMatrixService.java#L44) · [JspritOptimizerService.java L32](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/JspritOptimizerService.java#L32)


### O2 · Open web chat repeatedly retrieves full ride and roster data

Two five-second queries schedule approximately 24 reads per minute per active chat in the foreground, before message traffic. Request deduplication, tab visibility and latency affect actual counts.

**Change and verification.** Use compact membership/revision checks and fetch full state on change. Compare observed requests and bytes per idle chat-minute and verify revocation delay.

[RideChatPage.jsx L56](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/components/rides/RideChatPage.jsx#L56)


### O3 · Live viewer authorization work grows with fan-out

On the feature branch the live stream refreshes an authorization/sender view per viewer on wakes and periodic refresh. Multiple riders viewing the same updates multiply internal requests.

**Change and verification.** Coalesce bursts or batch scoped checks with explicit revocation guarantees. Measure ride-service reads per second, delivery latency and revocation latency under realistic viewer counts.

[handlers.go L172](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/websocket-service/handlers.go#L172) · [handlers.go L253](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/websocket-service/handlers.go#L253)


### O4 · GPS lookup size tracks historical ride membership

The reader materializes the full Redis rider set before batched position reads. Renewing a shared key’s expiry while a ride remains active can retain entries whose individual positions expired.

**Change and verification.** Bound or prune membership by last activity and enumerate in pages. Measure rows scanned, Redis calls and returned positions in a ride with many expired members.

[shared_positions.go L20](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/gps-service/shared_positions.go#L20) · [gps.go L73](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/platform/gps.go#L73)


### O5 · Club reads repeatedly transfer whole private histories

An open incident panel refreshes the full authorized report bodies every 15 seconds. Ledger queries return renewal history, trips and shares together. In split-database mode its separate membership and duty reads can also duplicate identity work.

**Change and verification.** Page summaries, load private detail when opened, resolve identity once per authorized request and keep export as a distinct scoped operation. Record bytes and queries for a club with a year of history.

[ClubIncidentService.java L33](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubIncidentService.java#L33) · [ClubLedgerService.java L30](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/ClubLedgerService.java#L30) · [privateClubPanel.js L11](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/components/clubs/privateClubPanel.js#L11)


### O6 · Several list endpoints grow without a bound

Admin users, rental booking/calendar history and a rider’s event tickets can be materialized in full. The tickets query additionally uses a background context, so a disconnected client does not cancel the query.

**Change and verification.** Add stable cursor/date-window contracts, migrate consumers and propagate cancellation. Test second-page completeness and database cancellation; compare time and peak memory with a large synthetic history.

[UserService.java L201](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/auth-service/src/main/java/com/ridersync/auth/service/UserService.java#L201) · [RentalOwnerService.java L193](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/java/com/ridersync/rental/service/RentalOwnerService.java#L193) · [ticket_repository.go L38](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/event-service/internal/infrastructure/postgres/ticket_repository.go#L38)


### O7 · Routing probes use real route requests and the latency metric is mislabeled

The health ticker issues one provider route query every 30 seconds per running instance, up to 2,880 per day. The metric named average latency stores individual latest observations.

**Change and verification.** Use a lower-cost readiness signal consistent with provider availability. Publish separate counters plus a histogram or explicitly named last observation. Verify call counts at idle and aggregate values with known request durations.

[main.go L168](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L168) · [main.go L173](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L173) · [main.go L461](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L461) · [main.go L493](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/routing-service/main.go#L493)


### O8 · The feature branch pays for the full frontend lane on macOS

npm installation, unit tests, Chromium and WebKit run in the macOS lane. The working checkout already separates platform-specific jobs. Splitting jobs has its own install and queue cost.

**Change and verification.** Evaluate the working planner on the feature branch. Compare representative successful runs by wall time, runner-minutes and test selection. Keep the WebKit evidence and avoid promising savings without measurements.

[ci.yml L82](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/.github/workflows/ci.yml#L82) · [ci.yml L110](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/.github/workflows/ci.yml#L110) · [ci.yml L87 · working](https://github.com/Edson-Edwin/RiderSync/blob/9bfd36e0e3f6e311d834f5e3314c44c4bde9ee81/.github/workflows/ci.yml)


### O9 · Four generated service executables add roughly 98 MiB to the feature checkout

The four binaries total 102,724,836 bytes by file size. The primary worktree already has their removal pending. Some service Dockerfiles copy the entire module before compiling, potentially invalidating layers on binary changes. File size is not Git’s compressed transfer size.

**Change and verification.** Keep build outputs in release artifacts, carry forward the pending removals, and narrow ignore/build context rules. Compare actual Docker context bytes and checkout transfer, using the same cache state.

[Dockerfile L8](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/gps-service/Dockerfile#L8) · [Dockerfile L8](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/websocket-service/Dockerfile#L8) · [.dockerignore L1](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/.dockerignore#L1)


## Verification, release and maintenance


### Q1 · The load script exercises a different transport from the app

The k6 scenario opens an old WebSocket URL and expects a 101 response. The current browser consumes an authenticated event stream through the gateway. The neighboring shell rate-limit script also uses a different port and API prefix from Compose.

**Change and verification.** Replace the fixtures with the client’s real streaming flow and lifecycle, using disposable identities. Count delivered, authorized updates and reconnect latency, and make unmet thresholds fail the run.

[websocket-load.js L15](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/tests/load/websocket-load.js#L15) · [test-rate-limit.sh L9](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/tests/load/test-rate-limit.sh#L9) · [api.js L529](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/api.js#L529) · [nginx.conf L156](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/gateway/nginx.conf#L156)


### Q2 · The legacy API fixture is misaligned with stock Compose

The auth DB fixture defaults to port 5432 while local Compose publishes 5433. The GPS journey uses an October 2025 fixed departure, historical payload fields and a fabricated fallback ride ID. It can fail before testing tracking.

**Change and verification.** Use environment-aligned fixtures, a generated future departure, the real returned ID and current tracking contract. Verify a clean deployment from its documented entry point.

[conftest.py L15](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/tests/e2e-api/conftest.py#L15) · [docker-compose.yml L11](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/docker-compose.yml#L11) · [test_gps_flow.py L37](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/tests/e2e-api/test_gps_flow.py#L37) · [test_gps_flow.py L51](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/tests/e2e-api/test_gps_flow.py#L51)


### Q3 · Some files named as tests perform live actions on import

Broad Python unit discovery imports local login and ride scripts. In this review, discovery reported two errors because the scripts contacted localhost without a fixture. Isolated knowledge and warm-up tests passed.

**Change and verification.** Move manual smoke scripts out of unittest discovery or guard their entry points. Supply an explicit disposable target for integration runs. Verify discovery without live services.

[test_auth.py L2 · working](https://github.com/Edson-Edwin/RiderSync/blob/9bfd36e0e3f6e311d834f5e3314c44c4bde9ee81/scripts/testing/test_auth.py) · [test_ride.py L3 · working](https://github.com/Edson-Edwin/RiderSync/blob/9bfd36e0e3f6e311d834f5e3314c44c4bde9ee81/scripts/testing/test_ride.py)


### Q4 · Optional database tests can silently skip in green Maven runs

The club wrapper provisions four fixture databases. Several other specialized tests require their own environment variables. This run observed 13 skipped tests across three successful Java builds.

**Change and verification.** Publish skipped test names and reasons in CI and require critical fixtures in a designated lane. Keep expensive coverage change-aware and rerun it on a compatible disposable database.

[with-club-postgres.sh L21](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/scripts/with-club-postgres.sh#L21) · [RideRecapPostgresTest.java L41](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/test/java/com/ridersync/rides/RideRecapPostgresTest.java#L41) · [ci.yml L197](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/.github/workflows/ci.yml#L197)


### Q5 · The Android release variant uses the development signing key

The tracked build assigns debug signing to release and still carries the template application ID. This is a distribution-readiness finding. The project documents the limitation.

**Change and verification.** Create explicit QA and distribution variants, supply signing via the release environment, and verify the signer and application ID of the built release artifact.

[build.gradle.kts L22](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/android/app/build.gradle.kts#L22) · [build.gradle.kts L44](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/android/app/build.gradle.kts#L44) · [README.md L153](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/README.md#L153)


### Q6 · Web static checks lack a maintained entry point

The feature branch installs ESLint and relevant plugins but package scripts do not expose lint. Large modules such as EventsFeed, CreateEventForm and RideService each exceed 1,000 lines. Size itself does not establish a defect.

**Change and verification.** Enable a small checked-in set of high-value lint rules. When changing these modules, extract cohesive parts behind existing test coverage, avoiding broad formatting-only churn.

[package.json L6](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/package.json#L6) · [EventsFeed.jsx L1](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/components/events/EventsFeed.jsx#L1) · [CreateEventForm.jsx L1](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/components/events/CreateEventForm.jsx#L1) · [RideService.java L1](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/java/com/ridersync/rides/service/RideService.java#L1)


### Q7 · A partial gateway start omits three static upstream dependencies

Compose’s gateway depends_on omits routing, media and notification, although the NGINX file declares static DNS upstreams for all three. Starting only the frontend or gateway and its dependency closure can leave names unresolved during NGINX initialization. Full-stack startup differs.

**Change and verification.** Align the dependency list with the static upstreams or support runtime DNS. Verify a fresh partial start and gateway restart in addition to the full-stack smoke.

[docker-compose.yml L31](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/docker-compose.yml#L31) · [nginx.conf L46](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/gateway/nginx.conf#L46) · [nginx.conf L58](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/gateway/nginx.conf#L58)


### Q8 · Default local ride routing references a service absent from Compose

The ride service is pointed at a graphhopper hostname that the stock Compose graph does not define. Without a separately provided engine the local road provider cannot answer those requests. Approximate fallback has different semantics.

**Change and verification.** Document and wire a supported optional engine/profile or a working externally configurable address; verify route provenance and graceful degradation with the engine both available and absent.

[docker-compose.yml L133](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/docker-compose.yml#L133) · [application.yml L62](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/ride-service/src/main/resources/application.yml#L62)


### Q9 · Club polling has a client parity gap

Accepted members can use club polls in the web workspace. The native club workspace exposes weekly plans and the new tools but no club-poll voting flow. This is a product coverage decision rather than a broken backend.

**Change and verification.** If Flutter users are intended to participate, provide a native voting entry or a clearly labeled web handoff. Verify the same member can view the winning option on either client.

[ClubWorkspace.jsx L179](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/frontend/src/components/clubs/ClubWorkspace.jsx#L179) · [clubs_screen.dart L517](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/lib/screens/clubs_screen.dart#L517)


### Q10 · Production tuning guidance duplicates an existing schema migration

The tuning script tells operators the rental location column is missing a spatial index. Flyway V7 already creates the same named GiST index in a normally migrated deployment. Running the maintenance script cannot establish that an observed slow query actually uses the index.

**Change and verification.** Update the runbook to inspect the migration version and the query plan with representative distances and row counts before proposing DDL. Keep schema ownership in Flyway.

[db-optimize.sql L31](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/scripts/db-optimize.sql#L31) · [V7__spatial_listing_index.sql L1](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/services/rental-service/src/main/resources/db/migration/V7__spatial_listing_index.sql#L1)


### Q11 · The native ride-briefing test misses its edit button

The full native suite failed when the owner attempted to edit the rider limit. The same test failed in isolation. Flutter reported that the tap missed the edit control. An otherwise identical temporary test passed after centering the control and waiting for scrolling to settle. This establishes a widget-test geometry issue. Actual phone behavior still needs a device check.

**Change and verification.** Scroll the button into the hit-testable area, assert it is hit-testable before tapping, and keep the existing changed-fields and limit-removal assertions. Repeat the check using a small-screen viewport.

[ride_briefing_admission_test.dart L94](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/test/ride_briefing_admission_test.dart#L94) · [ride_briefing_admission_test.dart L98](https://github.com/Edson-Edwin/RiderSync/blob/2ba89a9a4a36f3664c3182c122c2db3a738acb39/mobile/test/ride_briefing_admission_test.dart#L98)

## Verification record

| Command or check | Result |
|---|---|
| Git inventory and read-only parsers | Both snapshots inventoried. Java compiler parse, Go formatter parse, Babel, Dart formatter parse, Python AST and config parsers completed. No parser errors detected among the file types checked. |
| `go test -mod=readonly -short -p 2 -parallel 1 -count=1 ./...` | Passed in each of the eight Go modules at the feature revision, using the cached Go 1.26.11 toolchain and local fixtures. The short flag can skip long scenarios. |
| `mvn -o -B -ntp verify` | Auth 75 passed / 4 skipped, Rental 58 passed / 4 skipped. Ride via `bash scripts/with-club-postgres.sh mvn -o -B -ntp verify` had 129 passed / 5 skipped. Across all three, 262 passed and 13 skipped, zero failures/errors. |
| `python3 -m pytest -q -p no:cacheprovider test_ai_service.py` | Five passed with the local Python environment. A separate call to the handler still reversed synthetic route endpoints; both highway settings returned identical results. Negative braking events increased the test score from 75 to 83. |
| Disposable PostgreSQL with feature migrations through V45 | Active ride, one unconfirmed member, one follow-up. Before removal, one rider was unaccounted for and one task was open. After removal, one was unaccounted for and zero tasks were open. Migration files were applied in transactions. |
| Working unread deadline function with server-shaped input | Explicit ISO date returned null without a timezone and the expected calendar date when a timezone was supplied. Source inspection confirmed the Go response omits the zone. |
| `python3 -m unittest discover -s scripts/ci -p 'test_*.py'` | Feature 13 passed. Working checkout 22 passed. `python3 scripts/ci/validate-hybrid.py` and `docker compose --env-file .env.example config --quiet` also passed on both. Compose validation checks configuration structure. |
| Catalyst and knowledge checks | Working checkout passed four Python Catalyst tests, the Node Catalyst test entry point, six knowledge tests and 14 isolated warm-up tests. `python3 scripts/knowledge.py check` checked seven notes and 19 source markers. |
| Broad `unittest` discovery under `scripts/testing` | Failed on two imports attempting localhost requests. The isolated unit suites above passed. See Q3. |
| Web Vitest suite, feature revision | 700 tests passed in 100 files. The working checkout's focused unread-summary suite also passed both tests. |
| `flutter test --no-pub --concurrency=1 --reporter=expanded` | Feature revision had 284 passed, one skipped and one failed. The failing ride-briefing case also failed alone. Centering the edit control and settling the scroll in a temporary copy produced one pass. See Q11. |
| `git diff --check` and `git diff --cached --check` | Both snapshots passed the staged and unstaged whitespace checks. |


**Proposed engineering lesson for review.** When two leadership screens describe the same active ride, include a test that changes membership mid-ride and compares both screens after the change. The fixture for H1 caught an unresolved rider disappearing from one screen while remaining outstanding on the other.


The review did not run a hosted deployment, real email delivery, a production load test or a physical-device ride. The source and fixture findings above do not establish how often an issue occurs in production.
