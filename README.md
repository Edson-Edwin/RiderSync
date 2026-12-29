# RiderSync

RiderSync helps motorcycle clubs organize group rides. A leader can invite riders, agree on a route and stops, assign a co-leader or sweep, and run roll call at regroup points. Riders can review plan changes, chat with the group, save an offline ride pack, and choose when to share their location.

Event organizers can manage registrations, waitlists, and entry for free events. Rental owners can list motorcycles, manage availability, and review pickup and return records. A rental request records a quote and awaits confirmation. Paid checkout, refunds, and owner settlements still require a payment provider and reconciliation. [Rental and event workflows](docs/ride-coordination-and-account-controls.md)

## Start developing

To open the React web client, use Node.js 22 and npm. From the repository root run:

```sh
cd frontend
npm ci
npm run dev -- --host 127.0.0.1 --strictPort
```

Open `http://127.0.0.1:3000`. The web server forwards API and WebSocket requests to port 8001 by default. For sign-in, saved rides, and chat, start a backend as described in the [local development guide](docs/local-development.md). For a first code check on a small machine, the same guide includes a single frontend test that runs without Docker or an emulator.

See the [isolated Go benchmark](docs/go-candidates.adoc) for the experimental builds and compatibility limits.

## Find your way around

| If you are working on | Start here |
| --- | --- |
| Browser screens, forms, routing and client tests | [React frontend](frontend/) |
| Android or iOS screens, device setup and mobile testing | [Flutter client](mobile/README.md) and [mobile QA](mobile/QA.md) |
| Authentication, ride planning, rentals, events, chat or live locations | [Backend services](services/) and [gateway routes](gateway/nginx.conf) |
| Local service dependencies and database initialization | [Compose definition](docker-compose.yml) and [database initialization](DB/init-schemas.sql) |
| Deployment, configuration or release verification | [Documentation index](docs/README.md) and [CI workflows](.github/workflows/) |

## Try a group ride

Create a private ride and invite a second account. Accept the invitation as the second rider and open group chat. Have the leader change the meeting point, then review the update as the rider. At a stationary regroup, have the leader open roll call and the rider check in. Location sharing is a separate rider action. [Ride coordination](docs/ride-coordination-and-account-controls.md) · [Chat receipts](docs/ride-chat.md) · [Roll call](docs/ride-roll-call.md)

For a field trial, record what happens on the phones and on the road. The local QA backend uses fixture email and routing responses. Carrier delivery, outdoor navigation quality, and managed voice calls have their own verification steps. [Club pilot](docs/india-club-pilot.md) · [Navigation field checks](docs/navigation-field-pilot.md) · [Voice pilot](docs/ride-voice-pilot.md)

## Continuous integration

Pushes and pull requests run fast checks selected by the files that changed. For full QA, manually run both [RiderSync CI](.github/workflows/ci.yml) and [Mobile QA](.github/workflows/mobile-qa.yml) in GitHub Actions. RiderSync CI adds browser and cross-service tests. Mobile QA adds Android device tests and the extended iOS simulator checks. Leave GPS deployment disabled for a verification run.

## License

RiderSync uses the [MIT License](LICENSE).
