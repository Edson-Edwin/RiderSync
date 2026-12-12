# RiderSync mobile

Flutter mobile client with Rides, Explore, Events, and You tabs. Screens use the
authenticated backend for their data; unavailable services show errors and retry
actions rather than sample rides or simulated GPS.

The theme follows the actual web dashboard: black actions, neutral white/gray
surfaces, restrained green status accents, Inter body text and Plus Jakarta Sans
headings. The app reuses the web motorcycle logo and dashboard image. The rides
screen preserves its management heading, statistics, underline tabs and compact
cards, adapted to native navigation and enlarged text.

From **You**, open Messages, My tickets, Rent a bike, Your garage, Ride invitations,
and Safety contacts. Rental search supports pickup areas, distance/rate filters,
booking review and cancellation. Booking requests await owner confirmation;
the app does not collect payment. Paid tickets already attached to an account
display their entry QR code; cancelled tickets do not.

Organizers can invite/remove riders and edit, cancel or delete their events.
Event details retain waitlist membership after reopening. Garage and contact
forms support editing, and riders can choose their primary motorcycle.

## Development

Start the development backend from the repository root using the
[local development guide](../docs/local-development.md#run-the-compose-development-stack). Its API gateway must be reachable on port
8001. Routing also needs a reachable GraphHopper instance with its existing
working memory settings; this mobile update does not change those settings.

For an Android emulator:

```sh
cd mobile
flutter pub get
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:8001/api/v1
```

For a physical Android phone, connect the phone and development computer to the
same network and replace `YOUR_COMPUTER_LAN_IP` with the computer's LAN address:

```sh
flutter run --dart-define=API_BASE_URL=http://YOUR_COMPUTER_LAN_IP:8001/api/v1
```

`localhost` on a phone refers to the phone itself. Android debug builds permit
local HTTP. The iOS simulator's default development gateway is the Mac's loopback
address on port 8001. Supply a reachable HTTPS API for a physical iPhone.
Signed builds require explicit HTTPS API and public web origins.
The Flutter web build defaults to `/api/v1` on its own origin, so serve it behind
an API reverse proxy or supply `API_BASE_URL` and configure backend CORS.

```sh
flutter analyze
flutter test
flutter build apk --debug --dart-define=API_BASE_URL=http://10.0.2.2:8001/api/v1
flutter build web --release
```

The APK is written to `build/app/outputs/flutter-apk/app-debug.apk`. An APK built
with the emulator address needs rebuilding with the LAN URL for a physical phone.

## Live location

Join a ride, open its live map, and explicitly enable sharing. The app uses real
GPS, checks ride membership, and broadcasts through the authenticated location
API. Sharing persists while navigating inside the app and a banner provides a
stop action. It stops when the app enters the background or the user signs out.
This release does not provide background tracking or automatic SOS alerts.

The sender keeps one request in flight and one newest pending point. A slow
network does not build an unbounded position queue. The map refreshes the current
ride snapshot every three seconds while visible; chat polls every six seconds
while active. Lists are paged, location search caches at most 32 queries, and
profile uploads are resized and limited to 5 MB.

Chat keeps at most 250 messages in memory while allowing older-page navigation.
Read receipts are sent only for visible messages on the active screen. Retrying
an unchanged chat message or rental request reuses its idempotency key.

## Repeatable browser review

For the complete automated QA workflow, commands, feature coverage, CI gates and
remaining device checks, see [QA.md](QA.md). From the repository root, run
`python3 mobile/tool/qa.py unit` for analyzer, Flutter tests, accessibility and
coverage, or `python3 mobile/tool/qa.py all --device SERIAL` for every lane.
Relevant PRs and pushes run fast Flutter checks. Choose **Actions → Mobile QA → Run workflow** for Android API 31/35 emulators, iOS simulators, real local services, browser visuals and the 25 MB ARM64 APK budget.

After installing the frontend's existing Playwright dependencies and building
the Flutter web bundle, run from the repository root:

```sh
node mobile/tool/browser_smoke.cjs
```

The script serves the compiled app on a temporary loopback port and intercepts
API requests with isolated fixtures. It exercises sign-in, navigation, inbox,
chat, tickets, rental search/details/bookings, and small-phone ride creation.
Screenshots are written to `mobile/build/visual-review/`. Any browser exception
or unconfigured API request fails the check. This is a UI/contract smoke check,
not a substitute for testing against the deployed services.

## Validation on 12 November 2026

- `flutter analyze --no-pub`: no issues.
- `flutter test --no-pub --coverage`: 103 tests passed, including authentication
  resilience, accessibility, filled-action contrast, three branding image
  comparisons and RSVP-conflict recovery; measured application line coverage
  is 74.11% against the automated 70% minimum. All 42 Python QA-tool tests pass.
- All 16 real-backend contract scenarios pass. The automated five-scenario
  Android suite has passed on the USB phone with all 11 screenshot checkpoints.
  Workflow syntax validation passes; hosted API 31/35 CI execution is pending
  the workflow's first GitHub run.
- Android debug APK and JavaScript web release builds: passed. The installed
  secure-storage web dependency does not support WebAssembly; the normal
  JavaScript build succeeds.
- Event repository waitlist persistence: passed against an isolated PostGIS
  container, including isolation from unrelated users.
- Chromium fixture checks cover 390×844 and 320×568; widget checks also cover
  2× text, keyboard layouts, async request races, and access revocation.
- Native emulator runtime remains unverified: the dedicated `RiderSync_QA`
  Android 34 emulator crashed during boot in this environment, which has no
  `/dev/kvm`, before the app could be installed. Both default software graphics
  and a GPU/Vulkan-disabled retry were attempted.
- Physical Realme RMX3987, Android 16: optimized ARM64 release installed over USB,
  authenticated against the real local backend and rendered the web-matching
  dashboard. Ride detail, chat history, keyboard/send/persistence, event waitlist
  membership, rental search/details and confirmed booking cancellation were
  checked on-device. Location services were disabled;
  the app showed its recovery message, so device GPS broadcasting is unverified.
- Event optional-authentication tests and 10 ride-filter tests pass. Supplied
  expired credentials return 401 instead of silently becoming anonymous, allowing
  the app to renew its session and preserve personalized event/ride state.

## Small Android package

The debug APK is 221,726,248 bytes; it contains development tooling and several
processor architectures. The ARM64 release measured 21,135,374 bytes (21.14 MB),
a 90.5% reduction. Unused MapLibre, WebSocket-channel and Cupertino-icon
dependencies were removed; the implemented maps still use `flutter_map`.
Flutter's release build shrinks Android code/resources and unused icons.

For the connected ARM64 test phone and the local backend:

```sh
adb reverse tcp:8001 tcp:18001
cd mobile
RIDERSYNC_ANDROID_QA=1 flutter build apk --debug \
  --dart-define=API_BASE_URL=http://127.0.0.1:8001/api/v1
adb install -r build/app/outputs/flutter-apk/app-debug.apk
```

The QA build installs as `io.ridersync.mobile.qa`. The distribution app installs as
`io.ridersync.mobile`. For a release, set `RIDERSYNC_ANDROID_STORE_FILE` to the private
keystore path and supply `RIDERSYNC_ANDROID_STORE_PASSWORD`, `RIDERSYNC_ANDROID_KEY_ALIAS`
and `RIDERSYNC_ANDROID_KEY_PASSWORD` from the build environment. Build with
`flutter build appbundle --release --split-debug-info=build/symbols` and supply a production
HTTPS API via `--dart-define=API_BASE_URL=...`. Keep the symbols with each release. Release network
policy allows HTTP only to loopback for USB forwarding; debug builds also support
LAN/emulator development endpoints. For Play delivery, build an Android App
Bundle with the production URL so Play delivers each device's required binaries.

## Verification boundaries

Automated tests exercise authentication/refresh contracts, pagination races,
ride creation, invitation acceptance, chat, event RSVP and retries, profile and
garage updates, safety contacts, and bounded foreground location delivery.
Widget tests include a 320×568 screen, enlarged text, and the chat keyboard.
Browser visual checks use an isolated API fixture, not production accounts.

Before releasing, use two real test accounts and devices against the rebuilt
backend to verify:

- Registration OTP delivery, password-reset email, and session renewal.
- Public/code/invitation joins, ride lifecycle, chat between accounts, and
  unauthorized access rejection.
- Live positions on both phones, denied GPS permission, lost connectivity,
  stop sharing, app backgrounding, and sign-out.
- Route search with GraphHopper running, event creation/RSVP/bookmarks,
  photo selection/upload, contact CRUD, and the native phone dialer.
- Rental requests and cancellations against a real agency account, availability
  conflicts, ticket QR scanning, and organizer event changes between accounts.
- iOS build/signing and native permission prompts on macOS and an iPhone.

Event creation currently supports free public events; paid-ticket checkout is
not implemented in this client. Safety contacts open the device dialer and can
copy a location link; they do not dispatch an emergency notification.
The web's rental-agency onboarding/fleet/analytics portal and administrator
console are not implemented as native screens. Native release signing and a
production API configuration are also required before store distribution.

## Isolated native-device backend

Run the actual local service images without using production accounts or the
unrelated application on port 8001. The launcher requires Docker, Python 3, and
current `ridersync-render-{auth,rides,rentals,events,chat,gps,realtime}:test` images
(the same image names built by `tests/render/smoke.py --hybrid`). Infrastructure
images are PostGIS 15, Redis 7, Kafka 7.4, Python 3.11 and nginx Alpine. The real
media service uses the local `ridersync-dev-media-service` image.

From the repository root:

```sh
python3 mobile/tool/local_device_backend.py up
python3 mobile/tool/local_device_backend.py health
adb reverse tcp:18001 tcp:18001
cd mobile
flutter run --dart-define=API_BASE_URL=http://127.0.0.1:18001/api/v1
```

`up` keeps the services running on an isolated Docker network. The only fixed
host port is `127.0.0.1:18001`; individual service diagnostic ports are random and
also bound to loopback. Application containers have CPU and memory limits, and
the launcher waits for each one before starting the next. `adb reverse` lets an
attached Android device reach this loopback gateway. The gateway forwards auth, profiles, rides, map queries,
rentals, events, tickets, chat and tracking to their corresponding real services.
Media uploads and retrieval use the real local media service and disposable storage.

Disposable logins are `owner@mobile.test` and `rider@mobile.test`, both with
password `MobileTest123!`. Seed data includes garage and contact records, a joined
public ride, a pending private invitation, 65 chat messages for pagination, a
public meetup, a capacity-one event with the rider on its waitlist, and two rental
motorcycles near the fixture's Fort Kochi search location. Rental seeding verifies
pending requests and the owner's confirmed/active/completed lifecycle. All event
and ride dates are relative to startup. The owner can exercise ride lifecycle and
event management; the rider can exercise invitations, chat and waitlist removal.
Resource IDs and account details are stored in the ignored file
`mobile/build/local-device-backend/state.json` with owner-only permissions.

Auth, persistence, membership, RSVP, chat and location APIs are real. Email is
captured by a local HTTP sink, and routing/geocoding return explicitly fixed test
responses imported from the deployment smoke harness. This environment does not
verify outbound email, real road calculations or paid checkout.
No repository `.env` files or production credentials are read. The Docker network
is isolated from other project services; the email sink never sends mail.

To inspect verification codes or password-reset messages, and to clean up:

```sh
python3 mobile/tool/local_device_backend.py otp rider@mobile.test
python3 mobile/tool/local_device_backend.py mail rider@mobile.test
python3 mobile/tool/local_device_backend.py seed-rentals
python3 mobile/tool/local_device_backend.py refresh events
python3 mobile/tool/local_device_backend.py refresh rides
python3 mobile/tool/local_device_backend.py down
```

`down` removes only containers, anonymous volumes and the network labeled for
this launcher run. A failed startup keeps its state for inspection; use the
printed container names with `docker logs`, then `down` and `up` for a clean run.
Rebuild the relevant application image after backend code changes, then `refresh`
that service to preserve test data and sessions. Both event and ride refreshes
were checked against the running stack; anonymous reads still succeed and expired
credentials receive 401. This launcher
has been run successfully with healthy services and seeded accounts/rental data.
Native screenshots and sanitized accessibility snapshots are in
`mobile/build/device-review/`. The optional `android_ui.py --serial DEVICE`
helper supports app-scoped `inspect`, `tap LABEL`, `type TEXT`, `swipe up/down`
and `capture NAME`; it refuses to act when another app covers RiderSync.

From the repository root, run `scripts/testing/live-web-check` after installing
the frontend dependencies and Playwright Chromium. It starts the same disposable
backend, serves the production frontend build on loopback, and runs one browser
worker. The suite checks sign-up and event waitlists, private ride invitations
and live chat, and unpaid rental cancellation. It removes its Docker test stack
on exit. Run it separately from the native-device lane.

## Foreground location sharing

In the mobile app, open **Ride together** and tap **Share my location**. Accepted members of that ride can see the GPS positions you send. Sharing uses foreground location permission. Covering RiderSync with another app, locking the screen, or losing the GPS stream pauses sharing. Reopen the app and tap **Share again** to resume. Restarting the app requires a new sharing action. **Stop** ends updates on the device and requests removal of the last marker; if delivery fails the app offers a retry.

Only newly measured locations up to 30 seconds old are sent, with their measurement time. A receiver uses the server-reported fix age. At over 15 seconds it shows a delayed fix, and after 30 seconds it shows a last-known fix. A failed network read also marks existing positions as last known. Stopped riders have no marker. The service retains last-known points for up to 24 hours and filters riders who have lost membership. The foreground contract also applies when using a navigation app alongside RiderSync.

### Physical ride validation

| Device and role | Build and OS | Ride duration | Battery start → end | Mobile data used | Result |
| --- | --- | --- | --- | --- | --- |
| Physical Android sender, iPhone receiver | Pending | Unmeasured | Unmeasured | Unmeasured | Awaiting field ride |
| Physical iPhone sender, Android receiver | Pending | Unmeasured | Unmeasured | Unmeasured | Awaiting field ride |

Use two consenting riders on a multi-hour outdoor ride. A passenger or a stopped rider should record observations. Record the app revision, phone model, OS build, battery-saver setting, elapsed time, charge percentage, and per-app cellular bytes at departure and finish. Run the same route with sharing off for a comparison. Keep individual coordinates, phone numbers and private route details out of the public results.

| Scenario | Evidence to record on both phones |
| --- | --- |
| Foreground, stationary, then moving | Wall-clock time of each actual fix, delivery status and receiver marker age |
| Screen lock, then unlock | Time of lock, transition to delayed/last known, explicit resume and first new measurement |
| Switch to navigation or take a call | Lifecycle pause, receiver’s last-known marker, visibility of the stop and resume actions |
| Lose GPS or mobile coverage, then restore | Last received measurement, stale interval and time of first fresh delivered fix |
| Battery saver enabled | Changes to fix cadence, battery and data use |
| Stop, leave the ride, or revoke membership | Local collection stops; visible marker is removed or the sender sees an unconfirmed-removal warning |
| Reboot and reopen | No automatic restart of sharing; a fresh consent action starts the next session |

Until these measurements are available, battery consumption, cellular usage and real-phone behavior across these interruptions remain unverified. See [issue #40](https://github.com/Edson-Edwin/RiderSync/issues/40).

### Manual help requests

Open **Safety contacts → Manual help request**. Select the people you want to contact and review the request. Add GPS only if you want its coordinates, measurement time and accuracy included in the SMS. RiderSync sends the incident service the chosen contact IDs and a retry key. The GPS fix stays on the device until you choose to share the reviewed message.

Open an SMS for each selected contact and send it using your messaging app. On iPhone, Messages reports cancellation, failure or acceptance for sending. RiderSync saves that outcome when the server supports it. Older servers and Android keep the composer-opened or failed-to-open status. Delivery remains unconfirmed. Acknowledgment is recorded when the recipient follows their individual, expiring link and confirms. Reopen the request to refresh statuses, cancel an accidental request, or mark it resolved. Tell recipients directly about a cancellation if they already got an SMS.

Set the release Dart define `PUBLIC_WEB_ORIGIN` to the deployed HTTPS origin that serves `/sos/respond`. For example, pass `--dart-define=PUBLIC_WEB_ORIGIN=https://your-web-host.example` alongside the deployment's API settings, substituting its actual public web host. Native builds without a configured origin, and devices without data, offer untracked SMS and phone dialing. Saved ride-pack contacts remain usable offline; check their phone numbers before use. SMS and voice calls depend on cellular service.

## Private family location sharing

An accepted rider on an active ride can open **Family location sharing**, choose up to five existing RiderSync accounts by email and grant access for 15, 30 or 60 minutes. The phone requires group sharing to be stopped and removes this ride's previous group marker before starting. Family updates use a separate authenticated endpoint. A viewer signs in and opens **Profile → Location shared with me**. Sending another person a ride or screen URL does not grant access.

The owner's screen requests new foreground fixes while open. Leaving it, locking the phone, or losing GPS/upload access stops collection. Reopening it shows any remaining server grant without restarting GPS. Use **Remove** for one viewer or **Stop for everyone**. If Stop cannot reach the server, the phone stops measuring immediately and shows that removal is unconfirmed. Reopen the owner's screen when connected and retry. After an abrupt app kill, the server stops showing the last point 30 seconds after its measurement. The grant expires at the originally selected time.

The viewer sees the latest valid measurement, with its time, while the account can refresh access. Switching apps, changing accounts, an unsuccessful refresh or local expiry clears displayed coordinates. The app does not save family points to offline packs or export personal GPS tracks. To keep home private, start sharing after departure and stop before returning. Coordinates a recipient has already seen or recorded remain with them.

## Ride planner drafts

The planner saves one unfinished ride per signed-in account and reports whether the account has acknowledged the latest edit. An encrypted device copy keeps pending changes, including partially typed stops and briefing fields, for the same rider after sign-in. The device can queue a discard while offline. The planner presents conflicting account and phone versions before replacing either.

Publishing is a separate action. An interrupted publication keeps its original request identifier so **Retry previous publication** can retrieve the ride already created. Reopening a draft never publishes, sends invitations or enables tracking. An interrupted cover upload requires a new upload on the web or an explicit removal in the mobile planner.

The ride owner's **Duplicate as private draft** action reuses the title, vehicle, ordered stops and structured briefing choices. The new draft has no departure or return time and excludes photos, private notes and invitation data. Review the stop names for addresses before publishing.

## Ride plan updates and optional device alerts

An accepted rider can open **Ride details → Ride plan updates** to read old and new values, acknowledge the current version and review its history. A new version needs its own acknowledgment. Before starting a ride or handing a regroup stop to Maps, the app checks the latest server briefing. A cancelled ride allows acknowledgment of the cancellation and blocks navigation. When disconnected, riders can still open a previously saved offline pack, which shows when it was saved.

Owners and co-leaders can see outstanding recipients and request a reminder. A recorded reminder is an in-app event. Device delivery depends on rider permission, the provider and connectivity. **Profile → Ride update notifications** controls opt-in for this installation. Notifications use generic text. Opening one rechecks access on the signed-in account and never acknowledges the change.

For an FCM-enabled Android build, supply the matching Firebase Android client configuration at `android/app/google-services.json`. On iOS, register the environment-specific bundle ID with Firebase and configure its APNs key server-side. Supply the matching Firebase client plist to the archive command. The inbox remains available when push is disabled. See [iPhone builds and release gates](QA.md#iphone-release) for the simulator and archive commands.

Before enabling production push, use two signed-in handsets to check first-time permission, denial, foreground banner, background and terminated-app taps, token renewal, offline opt-out, account switch, and removed membership. A device push receipt does not establish that the rider read the announcement. [Firebase client setup](https://firebase.google.com/docs/cloud-messaging/flutter/get-started) and [message handling](https://firebase.google.com/docs/cloud-messaging/flutter/receive-messages)

## Riding clubs and weekly plans

From the sign-in screen, **Browse riding clubs** searches public names. Sign in and open **Rides → Riding clubs** to request membership, accept an invitation or create a club. Accepted members can see the roster and select all club notices, a daily digest or muted notices. Owners and organizers can manage requests, invitations and members. An owner can offer ownership to an accepted member. The recipient must accept before the owner becomes an organizer. Owners can withdraw or replace a pending offer. The last accepted owner can explicitly dissolve the club and its weekly plans.

**Weekly ride plans** lists club occurrences. An organizer can reuse a ride they own for up to twelve weeks on the India club calendar. The mobile app displays dates in the phone's local time zone. Organizers can move, skip or restore individual dates. Copying a future planned date opens the private ride planner for review. If the account already has a draft, the planner asks before replacing it. A club action never checks a rider in, publishes a ride, starts GPS, or cancels a separately published ride.

### Plan travel to an event

Open **Events → event details → My event itinerary** to save an event and link an existing ride or rental booking to your account. Review each item's actual status, pickup or meeting point, times and schedule warnings. When a source changes, use **Save reviewed details** to acknowledge it. Timing conflicts remain visible. Unlinking an item or discarding the itinerary changes only your personal plan. Reopen saved plans in **Events → My event trips**, including when an event is no longer in discovery.

Under **Event group rides**, a ride owner can propose a ride and the event organizer can approve it for confirmed attendees. Attendees open public rides or request an invitation to private rides. The leader reviews the request separately. Either the ride owner or the event organizer can withdraw the listing. A ride owner can also open **Ride details → Manage event listings** to review and withdraw consent even when the original event is private, deleted or temporarily unavailable.

**Find a rental for this event** opens a local review of the pickup area and times. Adjust both for travel and pickup, then search nearby listings. The list shows distance, rates and location. It does not check availability across a date range. Dates carry into the motorcycle's booking form, where the renter reviews and submits a separate request. An unresolved earlier request for that motorcycle reopens with its original dates.


### Free event entry and staff

Confirmed guests can open **Events → event details → My entry pass** and show the QR or private RS1 code. Volunteers use **Events → My event staff**, accept their invitation and paste the guest’s code into **Check admission online**. Wait for the server’s result before admitting the guest. An interrupted request can be retried for the same guest and event. An **Already admitted** result means a second admission must be refused.

The event owner can open **Event operations** to invite staff by account ID and change or revoke roles. A check-in volunteer verifies passes. A co-host can also manage RSVPs. An owner can copy the guest CSV after reviewing its contents and clipboard destination. Guests can share their event-specific reference with the host even while waitlisted. The export includes this reference, RSVP status and check-in flags. Paid ticket admission is a separate workflow.

For free events, guests can show a QR pass or copy its manual code. Staff open their assignments from Events, accept the offered role and paste the code for an online check-in. If the connection drops before confirmation, retry the pending check from the same account and device. Supported web browsers also offer camera scanning at the gate.
