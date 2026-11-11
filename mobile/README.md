# RiderSync mobile

Flutter mobile client with Rides, Explore, Events, and You tabs. Screens use the
authenticated backend for their data; unavailable services show errors and retry
actions rather than sample rides or simulated GPS.

The shared theme follows the web client's cool gray, near-black, emerald and
mint palette. Actions use a darker emerald for readable white labels. Cards,
forms and navigation share these tokens, and narrow layouts support enlarged
text without hiding actions.

From **You**, open Messages, My tickets, Rent a bike, Your garage, Ride invitations,
and Safety contacts. Rental search supports pickup areas, distance/rate filters,
booking review and cancellation. Booking requests await owner confirmation;
the app does not collect payment. Paid tickets already attached to an account
display their entry QR code; cancelled tickets do not.

Organizers can invite/remove riders and edit, cancel or delete their events.
Event details retain waitlist membership after reopening. Garage and contact
forms support editing, and riders can choose their primary motorcycle.

## Development

Start the development backend from the repository root using the project's
development Compose instructions. Its API gateway must be reachable on port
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
local HTTP; use HTTPS for production. For iOS development, use a reachable HTTPS
API or configure a local-development ATS exception in your own build settings.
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
- `flutter test --no-pub`: 80 tests passed.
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
images are PostGIS 15, Redis 7, Kafka 7.4, Python 3.11 and nginx Alpine.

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
also bound to loopback. `adb reverse` lets an attached Android device reach this
loopback gateway. The gateway forwards auth, profiles, rides, map queries,
rentals, events, tickets, chat and tracking to their corresponding real services.
Media upload storage is not part of this launcher.

Disposable logins are `owner@mobile.test` and `rider@mobile.test`, both with
password `MobileTest123!`. Seed data includes garage and contact records, a joined
public ride, a pending private invitation, 65 chat messages for pagination, a
public meetup, and a capacity-one event with the rider on its waitlist. All event
and ride dates are relative to startup. The owner can exercise ride lifecycle and
event management; the rider can exercise invitations, chat and waitlist removal.
Resource IDs and account details are stored in the ignored file
`mobile/build/local-device-backend/state.json` with owner-only permissions.

Auth, persistence, membership, RSVP, chat and location APIs are real. Email is
captured by a local HTTP sink, and routing/geocoding return explicitly fixed test
responses imported from the deployment smoke harness. This environment does not
verify outbound email, real road calculations, media uploads or paid checkout.
No repository `.env` files or production credentials are read. The Docker network
is internal; the email sink never sends mail.

To inspect verification codes or password-reset messages, and to clean up:

```sh
python3 mobile/tool/local_device_backend.py otp rider@mobile.test
python3 mobile/tool/local_device_backend.py mail rider@mobile.test
python3 mobile/tool/local_device_backend.py down
```

`down` removes only containers, anonymous volumes and the network labeled for
this launcher run. A failed startup keeps its state for inspection; use the
printed container names with `docker logs`, then `down` and `up` for a clean run.
Rebuild the relevant application image after backend code changes before starting
a new run. The launcher itself is syntax-checked; running `health` and native
flows against your installed images establishes runtime results.
