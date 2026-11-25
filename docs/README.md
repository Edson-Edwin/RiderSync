# RiderSync documentation

## Run and verify a checkout

| Task | Guide |
| --- | --- |
| Start the web client, connect a backend, check ports or run one test | [Local development](local-development.md) |
| Run the mobile app against an emulator or phone | [Flutter development](../mobile/README.md) |
| Choose unit, backend, Android device, visual or APK checks and find their reports | [Mobile QA](../mobile/QA.md) |
| Inspect the checks triggered by a branch or pull request | [CI workflow](../.github/workflows/ci.yml) and [mobile workflow](../.github/workflows/mobile-qa.yml) |

## Product behavior and field checks

- For ride leadership, account controls, location audiences, clubs, event entry, and rental handovers, read [ride coordination and account controls](ride-coordination-and-account-controls.md).
- For group chat access, delivery receipts, clear history, and reconnect behavior, read [ride group chat](ride-chat.md).
- For a rider who joins late, leaves early, or misses a checkpoint, follow the [roll-call guide](ride-roll-call.md).
- For real-user measurements, use the [Indian club pilot](india-club-pilot.md), [navigation field pilot](navigation-field-pilot.md), or [native voice pilot](ride-voice-pilot.md).

## Operate and maintain the services

- Start with the [hybrid deployment architecture](HYBRID_DEPLOYMENT.md) for service placement, provider dependencies, and verification. The [hosting walkthrough](HOSTING_STEP_BY_STEP.md) covers provisioning and deployment order.
- For the Render deployment configurations, see [free deployment](RENDER_FREE_DEPLOYMENT.md) and [production deployment](RENDER_PRODUCTION_DEPLOYMENT.md). Select the guide that matches your deployment manifest.
- For support-route monitoring, database restoration and rollback evidence, follow the [incident drill](support-incident-drill.md).
- For implementation conventions, see [pagination](PAGINATION.md), [storage and caching](STORAGE_AND_CACHING.md), [API performance](API_PERFORMANCE.md), and [date pickers](DATE_PICKERS.md).
