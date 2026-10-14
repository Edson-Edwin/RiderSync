# RiderSync mobile

Flutter mobile client with Rides, Explore, Events, and You tabs. Screens use the
authenticated backend for their data; unavailable services show errors and retry
actions rather than sample rides or simulated GPS.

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
- iOS build/signing and native permission prompts on macOS and an iPhone.

Event creation currently supports free public events; paid-ticket checkout is
not implemented in this client. Safety contacts open the device dialer and can
copy a location link; they do not dispatch an emergency notification.
