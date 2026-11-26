# Verification

This directory contains cross-service API, deployment and load checks. Run the commands below from the repository root unless a command changes directories. For a service implementation, start with its own guide and tests. Use this guide when choosing evidence for a change across layers.

## Choose a check for the behavior

| Change | Check | Prerequisites and scope |
| --- | --- | --- |
| Browser validation or state | In `frontend/`, run `npm test -- --maxWorkers=1 src/__tests__/apiRouting.test.js` for API routing changes. | Install the locked npm dependencies. Component tests can exercise mocked server responses. |
| Browser interaction | In `frontend/`, run `npx playwright test e2e/ride-sheet-mobile.spec.js --project=chromium --workers=1` for ride-sheet gestures. Choose a relevant spec and browser for other changes. | Install the Playwright browser and its system libraries. Verify focus, errors, and the effect of the action. Check whether the spec uses fixtures. |
| Flutter behavior | In `mobile/`, run `flutter test --concurrency=1 test/ride_roll_call_test.dart` for roll call, or substitute the affected test. | Requires Flutter and package dependencies. Device permissions and OS lifecycle need the [mobile QA lane](../mobile/QA.md). |
| CI selection logic | `python3 -m unittest discover -s scripts/ci -p 'test_*.py'` | Run after changing CI filters, planning or gates. Match the affected jobs against [.github/ci-paths.yaml](../.github/ci-paths.yaml). |
| Service boundaries or persisted state | `python3 tests/render/smoke.py --hybrid` for the hybrid service journeys, or `python3 tests/render/realtime_smoke.py` for realtime and notification delivery. | Each is a Docker integration run. Run one stack at a time. Use `--skip-build` only with correctly tagged images built from the revision under test. |

The [API fixture](e2e-api/conftest.py) expects both an API gateway and direct access to a test auth database. Point `API_GATEWAY_URL` and the `DB_*` settings at the same disposable environment. Check the fixture's default database port against Compose's published port. Inspect historical endpoint and payload assumptions before using these tests as release evidence. The scripts under `load/` contain hard-coded local URLs. Confirm the route, concurrency and target before any load run.

## Security checks

- For access-control changes, use synthetic identities to check allowed access, denied access and access after removal. Verify the response omits private fields and a rejected write leaves stored state intact.
- For asynchronous actions, check duplicate delivery, reconnect and replay after a lost response. Verify the final state in the owning service. For location or chat, also check revocation on an already-open screen.
- For an updated dependency, review lockfile and image changes, then run the applicable dependency audit. The frontend CI command is `npm audit --audit-level=high` and requires registry access. Record any unresolved advisory or unavailable scan separately from functional test results.
- Use test-only credentials and destinations for OTPs, notifications and provider callbacks. Review screenshots, traces and logs before sharing them.

## Quality and evidence

For a bug fix, capture the smallest failing scenario and rerun it after the fix. Use two independent sessions when the result depends on what a second rider can see. Record the revision, command, fixture or real dependency, test counts including skips, and first failure if any. Identify mocked boundaries explicitly. A green widget test can establish the offline screen's behavior. Closing an issue that calls for airplane-mode testing also needs the phone and OS result.
