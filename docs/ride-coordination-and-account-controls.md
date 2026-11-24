# Ride coordination and account controls

## Delivered behavior

- Starting navigation obtains a recent accurate GPS fix and calculates the rider's location → ride start → ordered checkpoints → destination. Personal navigation does not overwrite shared stops.
- Route geometry determines remaining metres and the next maneuver. Remaining provider step durations determine ETA when available; otherwise duration scales with remaining geometry. This is an estimate, not live traffic prediction.
- Poor fixes (accuracy over 100 m) do not advance navigation. Rerouting requires at least three off-route fixes spanning eight seconds, outside 60 m or twice reported accuracy, and has a 20-second cooldown. A failed reroute keeps the last route and reports the failure.
- Leaders publish edits through the existing authorized ride endpoint, with the revision captured when editing starts. Conflicting edits return 409. Visible maps refresh shared routes every five seconds and participants every 15 seconds. Navigation recalculates through remaining stops after a change.
- Rider details show update receipt age, supplied GPS accuracy, and the receiving connection state. Receipt age is not a guarantee of a new satellite fix. Quick statuses refresh every five seconds while visible and expire after 30 minutes. Need help does not contact emergency services.
- Shared stops have a named landmark, coordinates, directions, a QR code and share/copy controls. Ride links continue to require membership where applicable; the external directions link itself is public.
- Chat supports same-ride replies, accepted-member mentions, six reactions, up to five leader-pinned messages, paginated server search and meeting cards. Clear-chat boundaries still apply. Acknowledgements are separate from search views. Metadata survives idempotent retries and PostgreSQL persistence.
- Messages (`/messages`) lists joined/created ride groups with their latest personally visible message and actual unread recipient counts. Search and the unread filter apply to loaded groups; Load more groups fetches the next bounded membership page. Previews do not send read receipts. Arc swipe actions and a keyboard menu open the group chat or ride details. Visible inboxes refresh every 15 seconds and on return/focus; existing group chat still uses its live stream.
- Devices list refresh sessions and permit owner-only revocation. Rotation preserves session IDs. Revocation and MFA changes prevent session renewal; already issued access tokens remain valid until expiry.
- Authenticator enrollment requires the current password and a valid code. Secrets are encrypted; replayed TOTP codes and reused recovery codes are rejected. Ten one-use recovery codes are shown once. Web, agency web and Flutter sign-in accept authenticator/recovery codes. Enrollment is optional, including for privileged accounts; this release does not enforce enrollment by role.
- Login alerts use the existing transactional outbox and email transport. Admin operations show authentication email handoff failures, not proof of end-recipient delivery.
- Support includes moderation/dispute queues, recorded review decisions and audit history. Agency verification requires a separate administrator and current licence details; owner edits reset verification. Reviews do not issue refunds automatically.
- Account export includes the profile, garage, emergency contacts and recent security/support records. Cross-service ride/chat/event/booking export is a support request. Deletion creates a tracked review request; it does not automatically erase cross-service records. Administrators must transfer responsibilities before requesting deletion.
- Public privacy, terms, cancellation, support and location-sharing pages describe these implemented behaviors. Business retention rules and legal review remain operator responsibilities.

## Ride briefings and places

An organizer can publish experience level, group pace, terrain, estimated return, pillion policy and required gear. These fields are optional. The return time is the organizer's estimate. Each intermediate stop can also specify fuel, meal or rest, planned minutes and available facilities. Two visits to the same place can have different plans.

A participant cap counts the owner. An open ride admits riders until all places are taken. A ride that requires approval keeps applicants pending until the owner or a co-leader approves them. Approved applicants who cannot fit join the waitlist. An open place goes to the earliest eligible applicant. A rider can check their own position or cancel. Increasing the cap can admit waiting riders immediately. Switching from approval-required to open joining processes outstanding requests.

An owner can revise the briefing before the ride starts. The service rejects a cap below the current number of participants. Existing rides start with open admission and unlimited places. Deploy the ride service with migrations V16 and V17 before the web and mobile clients.

## Ride leadership

Before departure, the owner can open ride details and offer a role to a friend who has joined the ride. A club can appoint several co-leaders and one sweep. The sweep rides at the back and can report a gap in group chat. A co-leader who accepts before departure can manage the ride if the owner's phone loses signal.

| Action | Owner | Co-leader | Sweep | Rider |
| --- | --- | --- | --- | --- |
| Follow the route, post in chat and share a personal status | Yes | Yes | Yes | Yes |
| Invite riders and approve outstanding invitations | Yes | Yes | | |
| Edit or optimize the shared route | Yes | Yes | | |
| Pin or unpin a chat announcement | Yes | Yes | | |
| Start or finish the ride | Yes | Yes | | |
| Remove a participant or change private ride settings | Yes | | | |
| Offer or revoke a role, transfer ownership or delete the ride | Yes | | | |

The table describes roles within a ride. Platform administrators retain their existing moderation authority to delete rides.

An offer grants authority when the recipient accepts. The owner can cancel a pending offer or revoke an active delegation. To replace the sweep, revoke the current sweep's role and invite the next rider. A departing or removed delegate loses their role, and the service cancels any offer addressed to them. Members can see these changes in leadership history.

During a handover the current owner stays in charge until the recipient accepts. Acceptance makes the recipient the owner and the previous owner an ordinary rider in one database transaction. Outstanding offers from the previous owner expire. The current owner must transfer ownership before leaving. When a phone reconnects or a second device changes the roles, refresh the current roles before confirming another change.

Deploy the ride service with Flyway V14 and deploy the chat service before releasing the updated clients. The migration keeps earlier accepted secondary leaders as co-leaders. Chat checks the rider's current accepted role on every pin or unpin request.

The owner, co-leaders and sweep can also run attendance at departure, regroup stops and the finish. [Roll-call guide and club pilot](ride-roll-call.md)

## Rejoining an active ride

A participant who missed departure or became separated can request a meeting point from ride details. The owner or a co-leader chooses a named stop on the shared itinerary. The affected rider reviews the fixed destination and can accept or decline it. When the organizer changes the stop, the rider must review the new proposal and accept it before navigating. Marking arrival is an explicit action.

Riders can request directions to their accepted stop. The starting point is a recent reading from their own device. Any displayed travel time is a routing estimate and can change with traffic, weather, or a stop. The plan supplies the agreed destination without requiring riders to chase a moving group.

After losing signal, reopen the plan and check the latest stop before continuing. An external navigation app may keep displaying a destination that was already opened there. After changing or cancelling an agreement, the organizer should check that the affected rider has received the update. Regroup acknowledgments and roll-call attendance are recorded separately.

Deploy the ride service with Flyway V18 before releasing the web and mobile regroup screens. An accepted participant can use the feature after departure, including someone who missed the start. Ride registration and capacity rules still apply.

## Deployment order

1. Back up the database. Deploy auth, ride, rental, chat and realtime services before the frontend. Flyway applies auth V8, rental V8 and ride V9. Chat's idempotent schema initialization adds message metadata, pins and reactions. No manual SQL is needed when these service migrations are enabled.
   The Messages tab additionally needs chat's `GET /api/v1/chat/conversations?page=0` endpoint. Deploy chat first; startup adds the unread-recipient index automatically. Each summary page performs one membership request and one database query for at most 50 ride groups. Keep the existing `/chat/inbox` delivery acknowledgement endpoint enabled.
2. Configure a stable random `MFA_ENCRYPTION_KEY` on auth before enrolling users. Store it in the deployment secret manager and backup procedures. If absent, the existing JWT signing secret is the encryption-key input for compatibility. Changing either key used for encryption after enrollment requires a deliberate secret re-encryption/recovery procedure; never rotate it casually.
3. Preserve database-backed chat, existing service authentication, HTTPS origins, email outbox transport, Redis, and routing-provider configuration. In broker-delivered email deployments, provision the `security.login` topic and grant the auth producer and notification consumer access before rollout. Hybrid direct HTTPS email needs no additional Kafka topic. There is no fake success response when a required provider is unavailable.
4. Deploy the frontend. Existing clients can continue using the old chat payload and ride update contract; new fields are additive.
5. Confirm using two actual accounts/devices: both share GPS, select each other's markers, exchange statuses, navigate from different starting positions, receive a leader edit, and exercise chat delivery/read receipts. Test GPS/network loss and recovery in a safe stationary or passenger-led session. Browser-emulated GPS tests do not certify road navigation or phone background behavior.
6. Enroll a test administrator in MFA, save recovery codes, sign in again, revoke another session, and check login email handoff. Assign an operator to support/deletion/dispute queues before presenting them as a managed service.

## Verification scope

Java integration tests use isolated PostgreSQL/Redis containers; Go tests include persistence and race checks. Frontend unit tests exercise GPS geometry, progress, cancellation, noisy fixes, confirmed rerouting and route-update races. Playwright uses deterministic API fixtures for UI contracts, including phone Chromium and iPhone WebKit. These tests do not replace deployment checks against production routing, GPS, email or payment providers.

The existing `RIDERSYNC_LIVE_E2E` full-gateway flow is opt-in and requires a seeded local gateway and email/OTP fixtures. It must not be represented as passing when skipped. Test results and CI outcome are reported with the commit rather than hard-coded here.

Playwright is pinned to 1.63.0 because Linux WebKit r2370 in 1.64.1 can stall backdrop-filter rendering (https://github.com/microsoft/playwright/issues/43426). Re-evaluate the pin against a stable fixed browser release rather than relaxing browser assertions.

## Family location, group tracking, and saved routes

An accepted rider on an active ride can invite up to five existing, verified accounts by email to see their exact live position for 15, 30 or 60 minutes. The viewer signs in with the invited account. A forwarded page address grants no access. Each new measurement replaces the previous family point. A family invitation gives access to one rider and never reveals the ride roster, itinerary, other riders or a history of movement.

| Data | Visibility and retention |
| --- | --- |
| Family GPS point | A viewer can read it for up to 30 seconds from measurement and never past the invitation expiry. Stopping, removing the final viewer, leaving the ride or ending the ride clears it. A cleanup job runs every 30 seconds to erase stale measurements. If a stop cannot reach the service, the latest fix still ages out. |
| Family invitations | Riders can revoke one viewer or end the session. Rejoining a ride does not reinstate an ended session. Coordinate-free request records are eligible for deletion 24 hours after the original expiry. |
| Group tracking | Group sharing requires a separate grant for one active ride. Only confirmed members can view the last-known point while the grant is active. The grant expires after one hour or ends earlier on revocation, membership loss or ride completion. The ride service stores at most one backup measurement per rider per ride. Only its owner can retrieve it while the ride is active and the measurement is under 24 hours old. An hourly cleanup removes expired backup measurements. |
| SOS and SMS | Optional coordinates are included in the rider's reviewed message. The incident service receives contact IDs, stores the selected contact details and acknowledgment status, and expires links after 24 hours. Hourly cleanup removes the incident and recipients once the link has been expired for 24 hours. Sent SMS copies remain on the phones that hold them. |
| Offline itineraries | These contain the planned stops and contacts selected by the rider. Family points are excluded. The person holding a downloaded HTML file controls its deletion. If a home's location is sensitive, use a public meeting point when preparing a plan for download. |

## Account ride draft

The web and mobile planners share one unpublished draft per rider account. Wait for the saved status before switching devices. The draft can contain unfinished stop names, empty coordinates and partially entered dates. Opening it does not publish a ride, contact participants or start GPS sharing.

If another device changes the draft first, the planner stops saving and offers a way to review the account copy. Discarding removes the draft contents. The server keeps its revision so an offline device cannot silently restore the discarded version. A completed cover upload can sync between devices. After an interrupted upload, select the file again or remove the cover.

Owners can copy their own ride into a private draft. Review the stops and choose a fresh departure before publishing. Participants, join codes, old departure and return times, and personal notes do not carry over. Publishing uses the saved revision and a request identifier so retrying after a lost response returns the previously created ride.

## Ride plan updates and reminders

An accepted rider can review the previous and new details when the departure, meeting point, route or briefing changes. The latest update appears after joining and before navigation. The rider explicitly acknowledges that version. Leaders and co-leaders can check the roster and remind the riders who still need to acknowledge. Repeating the same request is safe, and a 15-minute cooldown limits new reminders. Cancellation records a separate update with a reason.

Device notifications are optional for each signed-in installation. A notification opens the ride for review and uses generic lock-screen text. RiderSync checks membership, opt-in, the current version and outstanding acknowledgment before handing a notification to Firebase. An already dispatched notification may still appear after a rider acknowledges or opts out. The app rechecks access when opened. Temporary delivery failures retry with backoff. A provider receipt leaves the in-app acknowledgment pending.

### Configure optional push delivery

Set `RIDE_PUSH_PROJECT_ID` in the ride service and configure Google Application Default Credentials for a service identity allowed to send Firebase Cloud Messaging messages in that project. On a host without a workload identity, mount the service-account credential as a secret file and set `GOOGLE_APPLICATION_CREDENTIALS` to its path. Leaving the project ID unset disables the delivery worker. The in-app workflow remains available.

For browsers, configure `RIDE_PUSH_WEB_API_KEY`, `RIDE_PUSH_WEB_AUTH_DOMAIN`, `RIDE_PUSH_WEB_SENDER_ID`, `RIDE_PUSH_WEB_APP_ID` and the public `RIDE_PUSH_WEB_VAPID_PUBLIC_KEY` from the same Firebase project. Browser enrollment requires HTTPS or localhost and notification permission. Android and iOS builds require matching Firebase app registrations. Apple delivery also requires the app's signed push entitlement and an APNs credential in Firebase. Use an opted-in test installation to verify a background notification, tap-through, acknowledgment and opt-out end to end before enabling launch delivery. [Firebase HTTP v1](https://firebase.google.com/docs/cloud-messaging/send/v1-api)

## Clubs and weekly rides

Anyone can search for a club by name. A signed-in, verified rider can request admission or accept an invitation. The roster is visible to accepted members. Owners and organizers also review pending invitations and requests. Club roles are separate from leadership on a particular ride. Leaving or removing someone from a club preserves their prior ride participation.

A member can choose individual club notices, a daily in-app digest or muted notices. The digest groups activity by the club market's time zone, Asia/Kolkata. Ride-change push permissions are managed separately for each device. A club owner can offer ownership to another accepted member before leaving. The current owner keeps the role until the recipient accepts. The recipient can decline, and the owner can withdraw the offer. A sole owner can explicitly dissolve a club with no other accepted members. If any other accepted member remains, account deletion requires a completed handover. An unanswered offer leaves the account and its clubs intact. After the successor accepts, deleting the former owner’s account preserves the club calendar and removes its links to the former owner and their source ride.

Owners and organizers can use one of their own rides as a weekly template for one to twelve dates. Accepted members see the calendar. Organizers can copy its named stops, coordinates, vehicle and reusable briefing choices into a private ride draft. Review the route before sharing it with the organizer team. Personal notes, participants, invitation codes and earlier departure dates are excluded. Opening the template preview leaves the organizer’s existing account draft intact.

Changing or skipping a single occurrence preserves the other dates. Creating the series does not publish a ride or enroll any riders. Once an organizer publishes a copied draft, that ride has its own attendance and cancellation controls.

## Event trips and riding groups

A ride owner can propose a planned ride for a published or ongoing event. The event organizer must approve it before confirmed attendees can discover it. A person who holds both roles still performs both actions. Waitlisted riders cannot browse the attendee directory. The shared card shows the ride title, departure and visibility. Each viewer sees their own membership state. Routes, private join codes, passenger lists and bookings stay outside the directory.

Either approver can withdraw a listing. Changing the ride owner, title, departure or visibility clears its approvals. An event organizer change requires the new organizer’s approval. A confirmed attendee can explicitly request an invitation to a listed private ride. The ride leader still decides admission. Opening the event or its directory does not join the ride.

My event trips holds an account’s personal links to an event, a ride they own or have joined, and their own rental booking. Opening a trip rechecks access and reads the current status and times from each service. If access changes or a service is unavailable, the rider can still find and unlink their saved plan. Removing a link leaves attendance, ride membership, payment and booking status alone. A change to linked times, locations or status is flagged against the rider’s last save, even if the new times still fit together. Re-saving the reviewed itinerary clears that notice.

From an event, riders can review and edit a suggested rental location and pickup and return dates before searching. Nearby results cover the search area. Availability and the booking request are confirmed separately in the rental flow. The planner compares known times and flags unknowns, including an immediate ride without a fixed departure. It does not estimate travel time from a pickup location to the ride meeting point.

## Free event entry and staffing

From a free event, a confirmed guest can display their QR pass or its equivalent manual code. A waitlisted guest can share their event-specific registration reference with a host. A reference cannot admit anyone. Cancelling and rejoining invalidates the previous pass.

The organizer invites a signed-in rider as a co-host or check-in volunteer. Each invitee accepts the specific role. Co-hosts can manage the guest list and check people in. Volunteers can verify a presented pass. Only the organizer can change staff roles or export a register. The export contains the event-specific guest reference, RSVP status and check-in flag. A checked-in registration cannot be cancelled.

For a published event the gate opens two hours before its scheduled start. An ongoing event can admit riders immediately. The gate closes at the published end, or 24 hours after the start when the organizer supplied no end time. Online confirmation is required at every gate. A volunteer who loses the response retries the same pass with the same attempt. An independent repeat scan reports the earlier admission. Gate volunteers should hold entry when the result is unconfirmed.

## Paid launch in India

RiderSync’s launch model is INR checkout for rentals and paid event tickets, with refunds and settlements to owners through a payment provider. Merchant test access and the commercial terms are pending. At this stage a renter can review a quote and send a booking request. Neither action moves money. A registration change does not issue a refund.

For new INR prices, one rupee is 100 paise. Keep the accepted rate, billing unit, duration and total with the booking. Historical records without recorded currency must remain identifiable. A reservation total measures booked value. Collected, refunded and paid-out amounts require their own provider records.

Before enabling checkout, the product owner needs to supply the cancellation schedule, any deposit and its release conditions, commission, and when the owner becomes eligible for settlement. Present the applicable amounts and terms before the rider authorizes payment. Paid-event entry requires a verifiable ticket tied to a captured payment and an allocated place.

### Provider sandbox acceptance

| Journey | Evidence to reconcile |
|---|---|
| Rider pays for a rental or the final event place | One provider payment in INR matches the accepted amount and one inventory allocation. A delayed, duplicate or reordered callback cannot issue an extra booking or ticket. |
| Checkout expires or the payment fails | The rider sees the actual outcome, the hold is released, and an eventual late capture is reconciled. |
| Rider cancels or disputes a charge | The receipt distinguishes the cancellation, refund requested, refund failed, refund processed and any remaining balance. Retrying uses the original provider reference. |
| Owner receives a settlement | The owner can trace the gross amount, deductions, refunds and net amount to a provider settlement. A held or failed settlement remains visible until reconciled. |

Run these journeys with the selected provider’s test merchant and linked owner account. Keep the provider IDs and reconciliation results with the acceptance record. Never include secret keys, bank details or raw payment credentials in an issue.

## Workshop, walk-in and cleaning time

In the owner calendar, select the listing for the individual bike. Enter a start, end and short reason for a workshop visit, walk-in reservation or cleaning block. Owners schedule cleaning manually. For a walk-in ending at 16:00, a separate cleaning block from 16:00 to 16:30 makes 16:30 the next available pickup, provided there are no other reservations. If the owner imports the same garage motorcycle twice, both listings share its schedule. Two distinct bikes of the same model can keep different schedules.

A pending request, confirmed booking, active rental or another block can prevent a change. Review the conflict and choose another time. If someone has already edited the block, reload its latest revision before editing again. The owner can inspect earlier revisions, including removals. Deleting the owner’s account clears private scheduling notes and their history.

On the bike details screen a renter can check the exact pickup and return times. The result shows availability without disclosing the owner’s reason or another renter’s details. Times can change between checking and booking. The reservation request checks the interval again.

## Pickup, return and damage disputes

Open the confirmed booking to record the fuel percentage, odometer reading, included equipment and existing damage. At the depot, review the same revision with the other person. Both people acknowledge independently. Until they agree, either can propose a corrected checklist. The earlier readings, photos and acknowledgments stay attached to their original revision. Updating the booking’s rental status does not certify its condition or authorize charges.

If the parties disagree at return, either can open a dispute against the specific revision, add their account and escalate it to RiderSync. One support reviewer claims responsibility. During escalation, that reviewer can inspect the disputed revision and, for a return dispute, the jointly acknowledged pickup baseline. Other staff can see an unassigned queue entry without access to the private photos. After the reviewer resolves the case, either party can open a separate case against a different checklist revision. Both parties keep the earlier case history until expiry. The reviewer’s decision does not debit a deposit or issue a payment.

Photos are private to the booking participants and the assigned reviewer within that review scope. An unattached upload expires after 24 hours. Attached evidence is retained for 30 days after return or dispute resolution, whichever is later. An unresolved dispute suspends expiry. A cancellation or expiry ends the evidence window for a rental that did not go ahead. Open a dispute before the evidence expires.

## Compare rentals for an exact trip

Choose a pickup and return time to see which bikes are available for the entire interval. The trip total uses the cheapest eligible single billing rate for each bike. For example, a 25-hour trip at ₹100 an hour or ₹900 a day costs ₹1,800 at the daily rate because it needs two 24-hour billing units. An explicit billing-unit filter limits the comparison to that rate. A monthly unit covers 30 days.

Each result keeps the winning listing’s location, terms and booking reference. When an owner has imported the same garage motorcycle twice, that physical bike appears once in the dated results. Changing the interval or expanding the area runs a fresh search.

Owners can publish the mileage allowance, fuel policy and pickup hours alongside their rental terms. Pickup hours are the agency’s stated hours. Availability checks use inventory blocks and bookings. The rental-rate total excludes any deposit, taxes or extra charges whose amounts have not been agreed. The booking request rechecks the quote, availability and reviewed trip terms before reserving inventory. The receipt preserves the terms accepted at that time.
