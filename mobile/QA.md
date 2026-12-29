# Mobile automated QA

RiderSync uses one runner, [`tool/qa.py`](tool/qa.py), for Flutter checks, isolated backend contracts, Android UI flows, responsive browser review, and release APK budgets. Run commands from the repository root. A successful run establishes the checks described here; it does not certify every device, external provider, or production deployment.

This document describes the implemented gates. Use the reports for the current commit to determine whether they passed; the presence of a test or this guide is not execution evidence.

## Reproducible environment

The [Mobile QA workflow](../.github/workflows/mobile-qa.yml) checks out Flutter at the exact revision `99889603182d2a9bb69504c3befbcda77e6c0c27`. Use that revision locally when reproducing CI. The workflow uses Ubuntu 24.04, Temurin Java 21, Node.js 22, Python 3, the committed Dart/npm dependency locks, and Docker Buildx for the isolated services. Android jobs run Google APIs x86_64 emulators on **API 31 and API 35**, with KVM, independently of the ARM64 release packaging check.

Install Flutter and Android SDK tools and accept their licenses before running locally. Put `flutter` and `adb` on `PATH`, or pass `--flutter /path/to/flutter` and `--adb /path/to/adb`. Backend lanes need a running Docker engine with sufficient memory for the application services. Visual checks need Node/npm and Chromium dependencies; the runner installs frontend npm dependencies and Playwright Chromium. On a fresh Linux host, run `python3 mobile/tool/qa.py visual --install-browser-deps` to include Chromium system libraries.

An authorized physical Android phone is optional: CI uses emulators. For a phone, enable USB debugging, authorize the host, and select its serial explicitly. The device lane installs and runs the integration-test app, so use a test device/profile rather than relying on an existing app session.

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
| Location/maps | Place picker, sharing permissions, stream recovery, compact events, 100-rider map state, revocation and account changes | [`place_picker_test.dart`](test/place_picker_test.dart), [`live_tracking_test.dart`](test/live_tracking_test.dart), [`live_location_feed_test.dart`](test/live_location_feed_test.dart) use local fixtures. Backend contracts cover membership, snapshot and stop. |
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

On pushes and pull requests, shared app changes select the quality checks and both Android versions. A device backend change selects both emulators. Widget tests and goldens select the analyzer, tests and coverage. Changes to the frontend npm lockfile, Flutter web shell or browser smoke script select the Flutter web build and Chromium checks. A change spanning both groups runs both on one runner. Shared app changes also run the release APK size check. Nightly and manual runs exercise every lane. The same full suite runs when a push lacks a usable baseline or GitHub cannot supply a complete pull request file list. Artifacts are retained for 14 days as `mobile-quality-evidence` and `mobile-android-<api>-evidence`. Branch protection can require **Mobile QA Ready**. It verifies that each selected lane passed. If change detection succeeds and both lanes were correctly skipped, GitHub reports the named check as skipped without allocating another runner.

## Checks still requiring device/provider validation

Before a release, review the generated screenshots against the current web design and inspect keyboard, scrolling, large text, TalkBack traversal, and system back behavior on representative phones. Browser screenshots are not Android rendering evidence, and native screenshot presence is not an automated aesthetic judgment.

Exercise actual GPS while moving, background/foreground transitions, denied and permanently denied location permissions, poor connectivity, and battery restrictions on physical hardware. Verify live map tiles, geocoding, route accuracy, provider keys/quotas, media selection/camera permissions, notification delivery, and any external dialer/navigation handoff in the intended environment. Local fixture responses cannot establish those behaviors.

For live tracking, use two authorized devices and synthetic ride participants on
an isolated deployment. Keep one map visible, then interrupt its connection,
restore service and repeat during a quiet ride. Measure from fix observation to
the first frame showing the new position and from recovery to a fresh frame.
Check p95 against 500 ms and five seconds respectively. Verify that stop,
membership removal, sign-out and backgrounding remove private data. Repeat
with `LIVE_STREAM_ENABLED=false` to check snapshot fallback. Record only
aggregate timings, dropped updates, CPU, memory and network bytes alongside
the build, device and network profile. Widget tests use fake time and HTTP,
so their recovery assertions cannot certify those device targets.

This workflow does not run iOS builds or native iOS UI tests. iOS signing, permissions, navigation, accessibility, and device behavior need a separate macOS/device lane. Production rollout also needs endpoint/signing configuration and any enabled payment-provider flow checked separately. Track those results alongside the automated reports; do not describe unexecuted or unsupported flows as fully verified.

### Optional frame timing

Use `--dart-define=LIVE_FRAME_METRICS=true` in a local profile build. While the
map is open, a Flutter integration harness with its live map context can read
`ProviderScope.containerOf(context, listen: false).read(liveFrameMetricsProvider)?.summary()`
from [the timing provider](lib/widgets/live_frame_metrics.dart). The default
build leaves collection off. No event log, disk persistence or external
reporter is attached. Closing the last map releases the fixed histogram.

The sample runs from the observation timestamp carried in the live fix to a
post-frame callback for the first frame painting the peer's changed position.
It excludes self, unknown viewer identity, initial placement, unchanged
positions, offline markers and points culled outside the viewport. Multiple
fixes coalesced into one frame contribute only the position painted. Report
missing or coalesced updates separately. The metric ends at Flutter frame
submission, before physical display. Cross-device clocks are uncalibrated.
Negative deltas are counted separately and excluded from p95. The reported
`p95_upper_ms` is the upper edge of the nearest-rank histogram bucket, null
for no samples or a p95 above 30 seconds. Check `samples`, `over_30s` and
`negative_clock_deltas` before interpreting it.

### Foreground map workload

From `mobile/` on Linux, use the same Flutter SDK and test harness with each
version. Run three fresh processes per version, reversing order in pair two.

```sh
getconf CLK_TCK
flutter test --no-pub --concurrency=1 --reporter expanded \
  --dart-define=LIVE_WORK_BENCHMARK=true test/live_tracking_work_test.dart
```

The `LIVE_WORK` lines contain aggregate counters for a local widget replay.
After five warm-up batches, each phase delivers 30 one-second batches of 100
visible riders. The first phase renews stationary observations. The next moves
all 100 markers in each batch. The harness checks each expected latitude on
the next pumped frame. Both phases keep the same stream and two scheduled
snapshot reads. All data is synthetic. Flutter's HTTP test override blocks
tile downloads. The resulting 400 responses are expected.

Divide `cpuTicks` by `CLK_TCK` for CPU seconds. These are Linux process totals
including Flutter's test engine, fixtures and assertions. `peakRssBytes` is
the largest resident set sample at a phase boundary or after a batch.
A widget replay uses virtual time and cannot establish battery life, radio
consumption, physical frame latency or phone memory. Use the device procedure
above for those checks.

For the negotiated tuple stream, run five alternating pairs using the
following command. The second command compares the same local JPEG decoded
at full resolution and at the physical sizes used for a map marker and a
profile photo. The fixture intercepts network image loading in memory.

```sh
flutter test --no-pub --concurrency=1 --reporter expanded \
  --dart-define=LIVE_WORK_BENCHMARK=true --dart-define=LIVE_NEGOTIATED=true \
  test/live_tracking_work_test.dart
flutter test --no-pub --concurrency=1 --reporter expanded \
  --dart-define=LIVE_WORK_BENCHMARK=true test/rider_avatar_test.dart
```

`AVATAR_BYTES` reports Flutter's decoded image size estimate for one photo
at a pixel ratio of three. Network bytes, GPU surfaces and temporary decoder
buffers are separate. Check portrait and landscape crops on the device,
including pan, zoom, offline styling and the fallback for a failed photo.
