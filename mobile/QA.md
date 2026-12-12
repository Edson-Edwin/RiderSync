# Mobile automated QA

RiderSync uses one runner, [`tool/qa.py`](tool/qa.py), for Flutter checks, isolated backend contracts, Android UI flows, responsive browser review, and release APK budgets. Run commands from the repository root. A successful run establishes the checks described here; it does not certify every device, external provider, or production deployment.

This document describes the implemented gates. Use the reports for the current commit to determine whether they passed; the presence of a test or this guide is not execution evidence.

## Reproducible environment

The [Mobile QA workflow](../.github/workflows/mobile-qa.yml) checks out Flutter at the exact revision `99889603182d2a9bb69504c3befbcda77e6c0c27`. Use that revision locally when reproducing CI. The workflow uses Ubuntu 24.04, Temurin Java 21, Node.js 22, Python 3, the committed Dart/npm dependency locks, and Docker Buildx for the isolated services. Android jobs run Google APIs x86_64 emulators on **API 31 and API 35**, with KVM, independently of the ARM64 release packaging check.

Install Flutter and Android SDK tools and accept their licenses before running locally. Put `flutter` and `adb` on `PATH`, or pass `--flutter /path/to/flutter` and `--adb /path/to/adb`. Backend lanes need a running Docker engine with sufficient memory for the application services. Visual checks need Node/npm and Chromium dependencies; the runner installs frontend npm dependencies and Playwright Chromium. On a fresh Linux host, run `python3 mobile/tool/qa.py visual --install-browser-deps` to include Chromium system libraries.

An authorized physical Android phone is optional: CI uses emulators. For a phone, enable USB debugging, authorize the host, and select its serial explicitly. The device lane installs and runs the integration-test app, so use a test device/profile rather than relying on an existing app session.

## Lightweight local checks on Linux

Run one check at a time from a RiderSync checkout with a systemd user session and cgroup v2. The runner uses at most one quarter of one CPU core, 384 MiB of memory, zero swap and 48 tasks. It runs at low priority, limits each job to five minutes and refuses a second job while one is active. It verifies the kernel limits before starting. Dependency installation, emulators, containers, browser suites and release builds are outside these commands.

```sh
scripts/testing/light-check diff
scripts/testing/light-check pipeline
scripts/testing/light-check web src/lib/offlineRidePack.test.js
scripts/testing/light-check mobile test/offline_ride_pack_test.dart
scripts/testing/light-check preview
```

The preview serves an existing web build on `127.0.0.1:4173` under the same limits. It starts no backend. The mobile command runs one host-side Flutter test file with dependencies already installed. The web command uses the checkout's installed dependencies and runs one test file in a single worker. Stop an active check with `systemctl --user stop ridersync-light-check.service`. A resource-limit exit means the check did not pass. Record that result and defer the heavier test to a suitable runner.

## Commands

```sh
# Analyzer, Flutter unit/widget/accessibility tests, Python QA tool tests, coverage.
python3 mobile/tool/qa.py unit

# Build/start isolated services and exercise their actual HTTP contracts.
python3 mobile/tool/qa.py backend

# Backend contracts, fresh fixtures, then Flutter UI flows on Android.
python3 mobile/tool/qa.py device --device emulator-5554

# Flutter web build, responsive browser interactions and screenshots.
python3 mobile/tool/qa.py visual

# Release ARM64 APK build, architecture/content checks and size budget.
python3 mobile/tool/qa.py package

# Run every lane, including the selected Android device.
python3 mobile/tool/qa.py all --device SERIAL
```

`device` already includes backend setup and contracts; a separate `backend` invocation is unnecessary before it. Device selection is automatic only when exactly one authorized Android device is connected. Missing, unauthorized, or ambiguous devices fail the lane.

Each invocation creates a fresh directory under `mobile/build/qa/<timestamp>/`. To choose the location, pass `--output /absolute/path/to/new-directory`; an existing directory is rejected to prevent stale evidence being reused. `--skip-backend-build` reuses locally built test images and is appropriate only when those images match the code under test. It still starts/checks the stack and runs backend contracts.

The local backend remains available for diagnosis after a run. Stop its owned containers/network when finished:

```sh
python3 mobile/tool/local_device_backend.py down
```

Do not run competing backend/device suites against the same local launcher state. Each backend smoke run creates fresh accounts and resources, but the launcher itself is shared on that workspace.

## Gates and failure policy

| Gate | Required result |
| --- | --- |
| Static analysis and commands | Successful exit, within bounded timeouts. Analysis failures, build failures, and missing prerequisites fail. |
| Flutter tests | Reported tests must complete successfully. Failed, skipped, incomplete, or absent test results fail. |
| Branding goldens | Exact image comparisons for login at 390×844 and 320×568, and a 320px ride card at 2× text. Bundled fonts, icons, locale and platform are fixed. Pixel differences fail the unit lane. |
| Application line coverage | At least **70%** of reported application lines. Generated files under `/proto/` and files ending `.g.dart` are excluded. An empty report fails. This is line coverage, not branch or feature coverage. |
| Backend contracts | Required cases pass against the guarded local stack. Native setup requires a successful backend manifest. |
| Android UI | All **5 scenarios** pass, with the exact **11 checkpoints** and corresponding PNG evidence. Missing report, missing screenshots, or invalid PNG signatures fail. |
| Browser smoke | Expected interactions complete without collected browser errors or unexpected API requests. Screenshots support review; there is no pixel-difference approval gate. |
| Release APK | ARM64 native libraries only, no debug kernel/Vulkan validation or removed MapLibre payload, and size at most **25 MB** (25,000,000 bytes). |

The local runner exposes `--min-coverage` and `--max-apk-mb` for investigation. CI uses 70 and 25 respectively; lowering a local threshold does not meet the standard gate. Test failure must be fixed or explicitly reported, not converted into a skip to make the build green.

The package lane produces `mobile/build/app/outputs/flutter-apk/app-arm64-v8a-release.apk` and split debug information under `mobile/build/symbols/`. CI includes both in the quality artifact when it selects the package check. Its API URL points to local QA. This verifies release packaging and size, not production endpoint configuration, signing, or store readiness.

## Coverage matrix

Widget tests generally use controlled HTTP/storage/location fixtures to exercise difficult states deterministically. Backend contracts call actual application services. Native UI tests use the real app and local services, with separate API setup/assertions to confirm persistence.

| Area | Automated coverage | Main sources and limits |
| --- | --- | --- |
| Authentication/session | Form validation, auth flows, refresh/session resilience, logout races; real registration/OTP and refresh rotation; native login/logout and secure-token clearing | [`auth_flows_test.dart`](test/auth_flows_test.dart), [`auth_session_resilience_test.dart`](test/auth_session_resilience_test.dart), backend and native suites. Email uses a local sink. |
| Rides | Models/contracts, pagination, discovery, details/member actions and owner lifecycle; public/private authorization and invitation codes; native search/join | [`mobile_flows_test.dart`](test/mobile_flows_test.dart), [`ride_pagination_test.dart`](test/ride_pagination_test.dart), [`feature_flow_regressions_test.dart`](test/feature_flow_regressions_test.dart), backend/native suites. Routes use local fixtures. |
| Chat/inbox | History pagination, drafts while sending, inbox navigation; real idempotency, receipts and privacy; native message sends and exactly one persisted message | [`chat_history_test.dart`](test/chat_history_test.dart), [`inbox_tickets_test.dart`](test/inbox_tickets_test.dart), regression and backend/native suites. |
| Events | Management forms, RSVP/waitlist recovery, capacity validation and paid/past boundaries; real waitlist/bookmark/owner CRUD; native RSVP/bookmark toggles and cancellation | [`event_management_test.dart`](test/event_management_test.dart), regression and backend/native suites. |
| Garage, contacts, profile/media | Form editing, optional-field clearing, avatar/media URL contracts; real CRUD, upload and authorization; native create/edit and persisted profile changes | [`account_editing_test.dart`](test/account_editing_test.dart), [`profile_contract_test.dart`](test/profile_contract_test.dart), [`rider_avatar_test.dart`](test/rider_avatar_test.dart), backend/native suites. Native camera/gallery interaction is not covered. |
| Rentals | Nearby search, pricing/date validation, stable booking idempotency/retry, bookings/cancellation; actual booking conflict/authorization checks; native search, review, request and cancel | [`rental_flows_test.dart`](test/rental_flows_test.dart), backend/native suites. A request is asserted as `PENDING`/`UNPAID`, not a completed payment. |
| Tickets | Ticket/inbox UI and authenticated service boundaries, unavailable checkout behavior | [`inbox_tickets_test.dart`](test/inbox_tickets_test.dart), backend suite. No successful paid checkout is claimed. |
| Location/maps | Place picker behavior and tracking permission/state handling; actual membership/snapshot/stop API contracts | [`place_picker_test.dart`](test/place_picker_test.dart), [`live_tracking_test.dart`](test/live_tracking_test.dart), backend suite. No outdoor GPS or live routing/provider accuracy assertion. |
| Layout/accessibility | Narrow phone/large-text layouts, labeled Android tap targets, text and filled-action contrast; three exact branding image comparisons; login at 320×568 with 1×/2× text and navigation at 1.6×; browser screens at 390×844 and 320×568 | [`ui_layout_test.dart`](test/ui_layout_test.dart), [`accessibility_guidelines_test.dart`](test/accessibility_guidelines_test.dart), [`filled_icon_contrast_test.dart`](test/filled_icon_contrast_test.dart), [`brand_golden_test.dart`](test/brand_golden_test.dart), [`browser_smoke.cjs`](tool/browser_smoke.cjs). These checks do not replace TalkBack or visual review. |
| QA infrastructure | Coverage/test-event/APK parsing, backend safety guards, launcher and Android UI helpers | Python `test_*.py` files under [`tool/`](tool/), executed by the unit lane. |

The authoritative backend case list is in [`backend_smoke.py`](tool/backend_smoke.py); native scenarios are in [`integration_test/app_flows_test.dart`](integration_test/app_flows_test.dart). The matrix summarizes coverage and does not imply every combination is exercised on the device.

Branding baselines live in `test/goldens/` and are checked by
[`brand_golden_test.dart`](test/brand_golden_test.dart). For an intentional design
change, use the pinned Linux SDK to run `flutter test --update-goldens
test/brand_golden_test.dart` from `mobile/`, inspect every changed PNG, then run
the test again without `--update-goldens`. Commit the reviewed images with the
design change. CI never updates baselines and publishes image differences from
`mobile/test/failures/` when a comparison fails.

## Real-service fixtures and credentials

The launcher uses isolated containers for PostGIS, Redis, Kafka and application services. Email delivery, routing, and geocoding use local HTTP fixtures. The backend guard verifies loopback URLs, container/network ownership labels, published ports, the isolated database, test secret, and fixture endpoints before creating data. It must not be pointed at a production stack.

Backend smoke creates unique `qa-<run>-owner/rider/outsider@mobile.test` accounts and per-run resources. It writes a private `backend-manifest.json` beside the public `backend.json` report. The device runner derives `device-defines.json` with restrictive file permissions, sets the app URL to `http://127.0.0.1:8001/api/v1`, and uses `adb reverse` to forward device port 8001 to the launcher's actual host port.

Native tests independently require `QA_ALLOW_LOCAL_TESTS=true`, an HTTP loopback URL whose path is `/api/v1`, distinct disposable `@mobile.test` rider/owner credentials, and an active `QA_RENTAL_LISTING_ID`. A missing rental fixture is an error. These settings come from the generated manifest, not personal credentials. Optional settings include `QA_RUN_ID`, `QA_MANIFEST_ID`, and `QA_RENTAL_SEARCH` (default `Fort Kochi`).

Native setup creates uniquely named rides/events; teardown removes only its recorded resources, cancels its tracked active bookings, removes matching per-run garage/contact entries, and restores its profile edit. Cleanup errors fail. Backend fixtures remain available until the isolated stack is removed, which supports inspection and native reproduction.

Keep `backend-manifest.json`, `device-defines.json`, and launcher state private: they contain disposable credentials. Do not upload the whole `mobile/build/qa/` directory or paste these files into issues. CI uploads an explicit evidence allowlist that excludes them. Public reports record outcomes/timings rather than authentication tokens.

## Evidence and triage

| Artifact | Purpose |
| --- | --- |
| `summary.json`, `summary.md` | Overall status, stages, command outcomes and test results. |
| `junit.xml` | CI-readable stage/test results, including reported backend and native cases. |
| `*.log` | Analyzer, Flutter machine events, service setup, build and driver output. |
| `lcov.info`, `coverage.json` | Raw line coverage and the filtered application coverage budget. |
| `backend.json` | Named real-service contract results and request-status evidence. |
| `native/report.json` | Five native scenario statuses, checkpoint timings/viewports, and service outcomes. |
| `native/*.png` | Eleven screenshots captured by the Flutter integration driver. |
| `screenshots/` | Browser screenshots for responsive review using deterministic browser API fixtures. |

Required native screenshot names are:

```text
01-authenticated-dashboard
01-signed-out
02-ride-membership
02-chat-delivered
03-event-joined-and-bookmarked
04-garage-created-and-edited
04-contact-created-and-edited
04-profile-persisted
05-rentals-search-results
05-rental-booking-review
05-rental-cancelled
```

The device lane uses `flutter drive` with [`integration_test/driver.dart`](integration_test/driver.dart) to export PNG/JSON files. Running the integration test directly with `flutter test` is useful for development but does not provide this host-side artifact bundle. For a targeted reproduction, preserve the existing local stack/manifest and run from `mobile/`:

```sh
QA_ARTIFACT_DIR=/absolute/path/to/new-native-evidence flutter drive \
  --driver=integration_test/driver.dart \
  --target=integration_test/app_flows_test.dart \
  -d SERIAL \
  --dart-define-from-file=/absolute/path/to/device-defines.json
```

Ensure the device port reverse still exists. Prefer a new complete `qa.py device` run for final verification so fixture setup and evidence completeness are checked together.

Start triage with the first failing stage in `summary.md`, then its log and related report. A missing prerequisite or incomplete screenshot bundle is a failed run, not evidence that feature assertions passed. Preserve failure evidence before rerunning into a new directory. The Android CI job also captures an emulator screenshot and filtered Flutter/AndroidRuntime logcat on failure.

Pull requests and pushes to `main`, `develop` and `microservices` run fast Linux checks selected by [mobile CI paths](../.github/mobile-ci-paths.yaml). Changes to Dart, Flutter dependencies, assets, tests or goldens run the pinned Flutter analyzer, widget and accessibility tests, and line coverage gate. Mobile tooling and native project edits select Python harness tests and syntax checks. If the change list is unavailable or incomplete, both fast checks run. Backend-only changes use the service checks in RiderSync CI.

For the full mobile suite, open **Actions → Mobile QA → Run workflow** and select the branch, or run:

```sh
gh workflow run mobile-qa.yml --ref main
```

A manual run includes the fast checks, Flutter web visual checks, the ARM64 APK size budget, Android API 31 and 35 real-service tests, and the extended iOS simulator matrix. A dispatch on the default branch also collects the resolved iOS native lockfiles. Manual evidence stays available for 14 days. An automatic Flutter failure uploads its diagnostics for three days. Successful automatic runs keep their check logs.

Branch protection can require **Mobile QA Ready**. The gate requires every selected check to pass. A confirmed empty selection skips the gate runner. When `main` and `microservices` push an identical revision with matching fast checks, the second run can reuse verified evidence. **Select mobile checks** links the original run.

## Checks still requiring device/provider validation

Before a release, review the generated screenshots against the current web design and inspect keyboard, scrolling, large text, TalkBack traversal, and system back behavior on representative phones. Browser screenshots are not Android rendering evidence, and native screenshot presence is not an automated aesthetic judgment.

Exercise actual GPS while moving, background/foreground transitions, denied and permanently denied location permissions, poor connectivity, and battery restrictions on physical hardware. Verify live map tiles, geocoding, route accuracy, provider keys/quotas, media selection/camera permissions, notification delivery, and any external dialer/navigation handoff in the intended environment. Local fixture responses cannot establish those behaviors.

The Android device lane and the unsigned iOS simulator lane have separate results. See [iPhone release](#iphone-release) for the native smoke, signed-device checks and release evidence.

### Offline ride pack on a physical Android phone (#39)

1. With a test rider signed in, save a ride with two named stops. Include one test contact and leave a second one unselected.
2. Enable airplane mode and turn Wi-Fi off. Force-stop RiderSync from Android Settings, then reopen it from the launcher. Open the saved pack and check stop order, coordinates, briefing and the selected contact. Check that the excluded contact is absent.
3. While the phone is offline, change a stop using the organizer’s account on another device. Reconnect the phone and check for changes. The saved copy should retain the original stop until the rider reviews and accepts the update.
4. Sign out and sign in as a different test rider. Confirm the previous rider’s pack is gone. Record the app revision, phone model, OS version and pass/fail for each step. Use fictional contacts and omit private route details from the issue.


## iPhone release

The universal Flutter target includes iPhone and iPad. The deployment target is iOS 15. Qualify the oldest supported device and OS on the exact candidate before advertising a minimum. QA defaults to `io.ridersync.mobile.qa` and production defaults to `io.ridersync.mobile`. Confirm ownership and registration with the Apple Developer team before signing.

### Linux verification record

The application and CI revision was `5ea98248f12428cbd79130e27f19db0d277a05d1`, verified on Fedora 44 x86-64 on 27 November 2026. The follow-up motorcycle-picker test targets the dropdown itself and passed with the two iPhone regressions. Each heavy check ran separately.

| Working directory | Command | Result |
| --- | --- | --- |
| `mobile` | `TZ=America/New_York flutter test --no-pub --concurrency=1 --reporter expanded` | 309 passed, 0 failed, 0 skipped. Uses Flutter test bindings and fixture transports. |
| `mobile` | `flutter analyze --no-pub --no-fatal-infos` | 0 errors, 0 warnings, 352 informational diagnostics. |
| `services/auth-service` | `mvn -o -B -Dtest=ManualSosIntegrationTest test` | 2 passed, 0 failed, 0 skipped. Testcontainers PostgreSQL, Redis and Kafka. Tested cancellation/failure/submission on reload and explicit contact acknowledgment. |
| `frontend` | `npm test -- --maxWorkers=1 src/components/__tests__/Sos.test.jsx` | 9 passed, 0 failed, 0 skipped. Web sender and contact fixtures. |
| Repository root | `python3 -m unittest discover -s scripts/ci` | 33 passed. Includes device selection, failure cleanup and private fixture handling. |
| Repository root | `python3 -m unittest discover -s mobile/ios/tests` and `python3 -m unittest discover -s mobile/tool -p 'test_prepare_ride_voice.py'` | 9 archive checks and 1 voice packaging check passed. |

The eight native XCTest cases await Xcode execution. The signed-device Keychain case explicitly skips on simulators. CocoaPods and Swift package locks, real APNs delivery, assistive-technology sessions, field energy measurements and TestFlight installation require the corresponding macOS, provider or device evidence below.

### Reproduce the candidate

1. On macOS install the Flutter revision, Xcode version and CocoaPods version selected by the mobile CI workflow. Select Xcode with `DEVELOPER_DIR` and install the requested simulator runtimes. From repository root run `python3 mobile/tool/ios_simulator.py` for the selected simulator or append `--extended` for older-runtime, large iPhone and iPad coverage. This creates and removes dedicated QA simulators one at a time. The extended lane sets dark appearance on the older iPhone and uses dark appearance with the largest Dynamic Type setting on the Pro Max. The simulator smoke saves a ride returned by a fixture transport, reopens the stop with the transport offline, signs out of local storage, then checks the second account. Native XCTest and the simulator Keychain exercise different boundaries from Linux widget tests. Review `mobile/build/qa/ios/summary.json` alongside the workflow result.

   For the real accounts, rides, events and rental journeys, first seed the disposable local backend as described in the backend section. Run `python3 mobile/tool/ios_simulator.py --backend-manifest /absolute/path/to/backend-manifest.json` on the Mac with the software keyboard enabled. The runner verifies the live local stack and places disposable credentials inside the simulator's private container. The regular hosted smoke uses fixtures.

2. From a clean macOS checkout, resolve the native dependencies and review the CocoaPods and Swift package locks. Commit the verified solver results and compare them on the next clean build. Confirm the relevant SDK is still accepted when submitting. [Apple submission requirements](https://developer.apple.com/news/upcoming-requirements/)
   Deploy Auth with Flyway migration `V23__sms_composer_outcome.sql` before testing persistent iPhone Messages outcomes across devices. Existing recipient records and earlier clients retain their original status. Test a legacy client against the migrated service and compare a cancelled or failed attempt with an acknowledged one after reopening.

3. Use a trusted Mac with a distribution identity, matching provisioning profiles, a registered app and App Store Connect access. Select the staging HTTPS gateway and deployed public web origin for QA. Supply an externally stored Firebase plist only when enabling push. Use a unique build number for each App Store Connect upload. With shell variables populated by the release environment, run the following from the repository root.

```sh
python3 mobile/tool/ios_archive.py build --environment qa \
  --team-id "$APPLE_TEAM_ID" --bundle-id "$IOS_PRODUCTION_BUNDLE_ID" \
  --api-base-url "$STAGING_API_URL" --public-web-origin "$STAGING_PUBLIC_ORIGIN" \
  --build-number "$IOS_BUILD_NUMBER"
```

4. For a push-enabled build, add `--firebase-plist /path/to/GoogleService-Info.plist`. Inspect the exported IPA's identity, profile and APS entitlement for the correct environment. Retain the archive, dSYMs, manifest, dependency locks and build number in the team's restricted release storage. Confirm symbolication against a controlled test crash. Use the same candidate for all subsequent checks. Upload the verified export using the team's authenticated App Store Connect workflow.
5. Install from internal TestFlight on a physical iPhone. Sign in with a disposable staging account, join a seeded ride, save an agreed stop, turn on airplane mode, terminate and reopen the app and read the stop. Reconnect, sign out, then sign in as a second rider and try the original pack and link. Repeat after upgrading from the previous build and after restoring an encrypted backup to a different phone. Check that the app switcher hides the private screen while the app is in the background. A reinstall or first upgrade from a build without the iOS installation marker requires a new sign-in and a fresh download of offline packs. Record what both people can see. Keep the public install link disabled until a real distribution destination is available.

For the device-only Keychain XCTest, connect a development-enabled QA iPhone and select its development provisioning profile. From `mobile/` with a configured Debug workspace run the following. Use the exported distribution build for the TestFlight installation and upgrade checks above.

```sh
xcodebuild test -workspace ios/Runner.xcworkspace -scheme Runner \
  -configuration Debug -destination "id=$QA_IPHONE_UDID" \
  -only-testing:RunnerTests DEVELOPMENT_TEAM="$APPLE_TEAM_ID"
```

### Qualify each advertised journey

Record the revision, build number, environment, device and OS, operator, pass/fail/skip counts, first failed step, remediation owner and retest for each row. Assign a named release owner, Flutter owner, backend/privacy owner and QA lead before the first internal build. The device and provider rows here are pending until the release team attaches results.

| Owner | Two-account or device check | Required observation |
| --- | --- | --- |
| Auth and privacy | Register, verify OTP, reset a password, sign in with MFA and a recovery code. Request export and deletion from Profile. Switch account during an open screen, share sheet, download or photo picker. Repeat after upgrade and reinstall. | The current account owns every visible record. Review status survives reopening the screen. Cancellation leaves the data private. |
| Club and rides | First-time rider finds the welcome card and buddy. Leader assigns a departure follow-up and another officer takes over. Exercise time-limited duties, copied routes, alternate incident reviewer and expense scope. Lose the publish response after commit and retry after app restart. | The second phone sees the open work, the agreed riders see their own records, and one publication ID survives retry. |
| GPS and navigation | Deny location, choose approximate/precise, use saved stops offline, open Apple Maps, lock, return and explicitly resume. Revoke membership or consent from the other phone. | Sharing pauses outside the foreground. Record the receiving device's last fix, stop time and revocation delay. Distinguish last known location and explicit check-in. |
| Chat and safety | Retry message, check sender receipts, revoke an open stream, prepare SOS, cancel Messages, send but leave unanswered, then acknowledge from a permitted contact. | Record each device's displayed state. No delivery or acknowledgment is inferred from opening a composer. Use Report message and verify the private support case. Cross-device sender blocking is outstanding. Resolve the public chat moderation scope before expansion. |
| Events and rentals | Two organizers attempt final admission, retry a lost response, remove an active volunteer. Race the final rental and retry after network change. Cancel a booking and try another rider's handover photo. | Persisted counts and receipts agree. Privileged views close on revocation. Exercise sandbox payment success, cancellation, pending and duplicate callbacks for enabled providers. |
| Media and handoffs | On real devices test limited Photos, denied permission, camera, HEIC with orientation, large image, cancellation, account switch, SMS/phone, map return and iPad share popover. | Uploaded pixels appear upright. Downloaded media has no private metadata. Only the permitted account can fetch protected images. Test forwarded and expired links in a signed-out browser and a second account. |
| Push and mixed devices | Exercise opt-in, refusal, token renewal, open on foreground/background/terminated app, repeated alerts, logout and membership revocation. Repeat invitations, handover, chat and stop-sharing with iPhone and Android in both directions. | Inbox works without push. Lock-screen text is generic. Each destination revalidates access. Verify both staging and TestFlight APNs delivery with the matching profile. |

Invitation, ticket and SOS HTTPS links use the deployed web flows for this release. Exercise cold browser start, authentication, expiry and account switching on the staging public origin. Native universal links require separately verified domain associations.

### Pilot, App Review and recovery

- Exercise light and dark system appearance, largest accessibility type, keyboard and one-time-code autofill, focus order and VoiceOver, Reduce Motion, safe areas, back gestures and sheets. Test a small screen and Face ID phone, plus iPad rotation and Split View. Repeat with Low Power Mode, incoming calls, weak signal, network switching, server failure, low storage, a locked screen and forced termination.
- With first-time riders, organizers and assistive-technology users, measure unassisted completion while stopped for joining, reading the offline stop, identifying viewers, stopping sharing and explaining unanswered SOS. Profile cold launch, memory while scrolling maps and selecting photos, network bytes and energy with Instruments. Compare repeated rides using the same brightness, route, moving time, temperature, battery percentage points per hour, fix age and recovery time. Keep rider coordinates and private messages out of evidence. [Navigation field protocol](../docs/navigation-field-pilot.md)
- Review the final archive and SDK privacy manifests, required-reason declarations, privacy labels, retention, support/privacy URLs, deletion, moderation, age rating, export compliance and any enabled payments. Prepare screenshots and reviewer access to a seeded ride with workable OTP instructions. Retest any moderation gap before advertising the affected surface. [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- Keep external testing gated on signed install **and upgrade**, passing critical journeys, an accessible SOS and stop-sharing flow, mixed-device revocation, and closure of critical crash, privacy and data-loss defects. Set numerical launch, crash and battery thresholds from the first physical baseline before expanding. Record each skipped critical check with its owner.
- During staged exposure, the release owner monitors symbolicated crashes, launch, OTP, publication retries, stale fixes and push-open failures by build. Rehearse pausing rollout, disabling a faulty optional provider, checking old-client compatibility and shipping a corrective build. Keep a timestamped decision and retest record.
