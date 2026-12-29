# Release route inventory

A rider opening a map needs a valid session, an accepted ride membership, a fresh roster and a working live stream. A successful gateway health probe checks only a fraction of that path. Use this inventory to identify the owner before testing a feature.

## Choose the entry point

- In development, [Vite](../frontend/vite.config.js) proxies `/api` and `/ws` to `VITE_API_PROXY_TARGET`, defaulting to the local gateway on port 8001. [Compose](../docker-compose.yml) publishes the [web server](../frontend/nginx.conf) on port 3001 and the [gateway](../gateway/nginx.conf) on port 8001. Start the relevant profile or use `--profile full`. A configured proxy route to a stopped optional service can return 502.
- The [web router](../frontend/src/apiRouting.js) selects build-time service overrides before `VITE_API_URL`, then falls back to same-origin `/api/v1`. Set all seven direct origins for the [six Render services and Catalyst GPS](HYBRID_DEPLOYMENT.md). The frontend host needs its own proxy for any same-origin fallback. Rebuild after changing public origins. Never put secrets in the browser build.
- [Flutter](../mobile/lib/core/network/api_client.dart) uses `API_BASE_URL` for most requests. Point it at one gateway covering the entire API. `REALTIME_API_URL` can override the live origin separately. The [hosted gateway](../gateway/templates/default.conf.template) expects HTTPS origins without paths or trailing slashes. Its [entrypoint](../gateway/docker-entrypoint.d/15-ridersync-config.sh) builds the CORS allowlist and optional AI and media mappings.
- [The Singapore candidate generator](../scripts/india_candidate.py) adds a gateway, media and AI to a separate copy of the paid hybrid blueprint. It still needs Catalyst GPS, database, provider and storage configuration. Generating YAML creates no infrastructure. A separately provisioned gateway is needed for a single-origin client on the original hybrid blueprints.

## Trace a request

Paths below follow `/api/v1` except for the explicitly marked root stream. The override column uses the middle of `VITE_*_API_URL`. “Core” means the default Compose services. “Hybrid” describes a direct split client or a gateway configured for those same services.

| Client action | Representative request | Override | Compose owner and profile | Hybrid owner and dependency |
| --- | --- | --- | --- | --- |
| Sign in and load profile | `POST /auth/login`, `GET /users/me` | AUTH | auth-service, core | Render auth |
| Open ride and store history | `GET /rides/{id}`, `POST /rides/{id}/locations` | RIDE | ride-service, core | Render rides. Live delivery has a separate acknowledgement |
| Group chat | `GET /chat/messages`, `GET /chat/events` | CHAT | chat-service, live | Render chat. The event stream uses the bearer header and requires unbuffered forwarding |
| Nearby riders and route check | `POST /gps/nearby`, `POST /tracking/check-off-route` | GPS | gps-service, live | Catalyst AppSail. Verify readiness, ride access and permitted origins |
| Publish and reconcile positions | `GET /ws/clock`, `POST /ws/broadcast`, `GET /ws/locations` | REALTIME | websocket-service, live | Render realtime with shared Valkey. `/ws/ingest` supports WebSocket upgrade |
| View live riders | Root `GET /ws/tracking` | REALTIME | websocket-service, live | Render realtime. No API prefix. Preserve query parameters, disable buffering and omit query strings from logs |
| Browse events and view tickets | `GET /events/categories`, `GET /users/me/tickets` | EVENT | event-service, events | Render events. The tickets exception takes precedence over auth's users prefix |
| Find a rental | `GET /rent/bikes/nearby` | RENTAL | rental-service, rentals | Render rentals |
| Route and find places | `POST /routing/calculate-route`, `GET /geocoding/search`, `GET /geocoding/reverse` | ROUTING, GEOCODING | routing-service, core | Render rides through MapRoutingController, with OpenRouteService credentials by default |
| Upload and read a photo | `POST /media/upload`, `GET /media/files/{name}` | MEDIA | media-service, media | Optional media deployment. Use durable storage, a public read origin and a permitted browser origin |
| Request route ordering or heuristic score | `POST /ai/optimize-route`, `POST /ai/safety-score` | AI | ai-service, ai | Optional API. Use the gateway for browser CORS. No first-party UI request is required for either heuristic |
| Deliver account email | Auth outbox for OTP, reset, security login and account deletion | AUTH | Kafka to notification-service, core | Auth uses direct HTTPS email delivery. The worker exposes a health probe. The local communication proxy prefix provides no public email API |

## Check the fallbacks and release gates

- **Locations.** The [web stream](../frontend/src/lib/trackingStream.js) opts into `pulse=1` and `compact=1`. Receipt of a named pulse enables the 2.2 second silence timer. Legacy servers can remain quiet. Recovery rechecks access through the snapshot endpoint, cancels obsolete stream callbacks and reconnects with current credentials. Full frames remain valid. The [map](../frontend/src/hooks/useLiveRiders.js) keeps periodic reconciliation and removes peer locations on access denial. Test removal, stop, resume and a replica restart with two synthetic accounts. A snapshot or server acknowledgement alone cannot measure when a rider saw the update.
- **Navigation.** The [local Go service](../services/routing-service/main.go) uses OSRM and Photon. A straight-line estimate after a routing failure cannot establish a drivable route. The [Render profile](../services/ride-service/src/main/resources/application-render.yml) disables route estimates. Unless explicitly overridden, the browser uses the rides origin for routing, and the routing or rides origin for geocoding. Verify provider quotas and a real route before release.
- **Optional origins.** The original hybrid manifests omit media and AI. Absent `MEDIA_URL` or `AI_URL` mappings return 404 at the hosted gateway. Without an override or a gateway, browser requests fall back to the frontend host. For direct media, configure `MEDIA_CORS_ORIGINS`. The upload owner accepts a 5 MiB image and 6 MiB multipart request. The client resolves relative file URLs against the media origin. Verify a read after restart and from another replica. Confirm real provider email receipt separately from the outbox acknowledgement.
- **Capacity.** Run regional load and failure checks only on the intended isolated deployment. Start with an accepted group, verify a second viewer and revoked access, then exercise ten groups of 100. Record upload-to-display p95 against 500 ms, recovery against five seconds, dropped updates, and client and server resource samples. Local fixtures cannot certify these targets.

## Reproduce the contract checks

From the repository root with Python, PyYAML and Node 22 installed, run the first command below. The second command also needs Nginx and permission to bind ephemeral loopback ports.

```sh
python3 scripts/testing/test_release_routes.py -v
RUN_RELEASE_PROXY=1 python3 scripts/testing/test_release_routes.py -v
```

The checks run the web router, inspect service registrations and provider manifests, and optionally send the same 23 cases through both Nginx configurations. The local chain includes frontend Nginx and the Compose gateway. The hosted chain includes the generated optional routes. The proxy check uses local HTTP echo upstreams to compare method, path, query and owner. It does not authenticate riders, verify TLS or simulate provider availability, stream timing or a WebSocket handshake. Use the disposable [hybrid](../tests/render/smoke.py) and [realtime](../tests/render/realtime_smoke.py) suites for service behavior.

For web delivery, run `npm run build` and `node scripts/web-delivery-benchmark.mjs dist` in `frontend/` with Playwright Chromium installed. The browser intercepts requests locally and records unique JavaScript and CSS gzip bytes over a five-second sample per route. Vendor map assets must be absent on the homepage and ride list, and present when the map canvas appears. The browser task and heap readings are machine-dependent. The canvas check excludes provider tile availability.

### Optional peer frame timing

Run `node scripts/web-delivery-benchmark.mjs dist --peers` from `frontend/` to inject four batches of 99 synthetic peer fixes at one-second intervals into a local browser with a fixture map style and a mock event stream. The check requires all 99 marker wrappers to use absolute positioning and all 396 updates to qualify for timing. Its single-browser injection time excludes GPS acquisition and network delivery.

To measure a disposable session in a browser, set `window.__RIDERSYNC_MEASURE_PEER_FRAMES__ = true` before navigating to the map within the app. Read `window.riderSyncPeerFrameTiming()` while the map is open. Unmounting the map clears its samples. Delete the opt-in flag before opening another map. No data is sent or stored persistently.

The latest 512 accepted observations produce a nearest-rank p95 in milliseconds. A frame can queue up to 128 peer elements. Only the newest fix per element in a frame is counted. The aggregate also counts superseded samples, negative clock differences and exclusions such as hidden or offscreen markers. HTTP snapshots and self fixes are excluded. The initial stream can contain older replayed fixes. Allow it to settle and collect a fresh window before interpreting results.

The measuring browser compares its wall clock to the shared fix timestamp at a scheduled frame callback. Clock skew, browser scheduling, viewport overlap and layout work affect this measurement. A positive clock offset can inflate the estimate. A marker inside the viewport can still be obscured. The callback cannot establish actual paint, completed interpolation or what a rider saw. Keep this diagnostic disabled outside a measurement session.
