# Working on RiderSync

This guide applies throughout the repository. Read the closest scoped guide for each area you change. For a change that crosses a service boundary, read the guides on both sides.

For questions spanning services, start with the [engineering knowledge base](docs/knowledge/Home.md) or run `python3 scripts/knowledge.py search "your question"`. Read the matching source before relying on a note. When changing a documented behavior, update the relevant note and run `python3 scripts/knowledge.py check`.

| Area | Start here |
| --- | --- |
| Web and native clients | [Frontend](frontend/AGENTS.md) · [Mobile](mobile/AGENTS.md) |
| Accounts, group rides, rental bookings and events | [Auth](services/auth-service/AGENTS.md) · [Rides](services/ride-service/AGENTS.md) · [Rentals](services/rental-service/AGENTS.md) · [Events](services/event-service/AGENTS.md) |
| Chat, location updates and live connections | [Chat](services/chat-service/AGENTS.md) · [GPS](services/gps-service/AGENTS.md) · [WebSocket](services/websocket-service/AGENTS.md) |
| Media, notifications, routing and AI | [Media](services/media-service/AGENTS.md) · [Notifications](services/notification-service/AGENTS.md) · [Routing](services/routing-service/AGENTS.md) · [AI](services/ai-service/AGENTS.md) |
| Shared Go packages | [Platform](services/platform/AGENTS.md) |
| Compose, hosted infrastructure, CI and reverse proxy | [Deployment](deploy/AGENTS.md) · [Workflows](.github/workflows/AGENTS.md) · [Gateway](gateway/AGENTS.md) |
| Test selection, security review and release evidence | [Verification](tests/AGENTS.md) |

## Make the change

- Start with the rider, organizer or owner action that should work. Trace the client call through the relevant gateway route to the service that owns the data. The local Compose and hybrid deployments route some requests differently. For root Compose files, Render manifests and Docker Bake changes, also consult the deployment guide above.
- Inspect the current branch and working tree before editing. Preserve unrelated work, generated reports and local configuration. Use the service's existing validation, authorization and error conventions.
- When changing a shared contract, check both clients, serializers, consumers, migrations and retries. Preserve existing records and support the deployment order needed for old and new clients to coexist. Extend a released database schema with a new migration in the owning service. Check fresh initialization as well as upgrades if the change affects both.
- Enforce membership, ownership and consent in the service reading or writing the resource. Cover revocation for live or cached data. Distinguish observations the app can verify, such as an explicit check-in, from evidence that requires an external provider or a real rider.

## Verify and report

Start with a focused test in the affected module. Escalate to a contract, browser or device check when the behavior crosses that boundary. Use the verification guide for test selection across directories, including tests under the clients or services. Run heavy jobs sequentially on small machines. Use disposable local accounts and keep tokens, message contents, precise coordinates and provider credentials out of shared test evidence.

Before handing off, review the diff and run `git diff --check` (and `git diff --cached --check` for staged changes). Report the behavior verified, the actual command and result, and any skipped checks or outstanding device or provider dependencies.
