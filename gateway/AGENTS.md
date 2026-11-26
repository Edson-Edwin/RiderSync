# Nginx gateway

The local Compose gateway mounts `nginx.conf`. The Render gateway image uses `nginx.render.conf`, `templates/default.conf.template`, and `docker-entrypoint.d/15-ridersync-config.sh`. Determine which topology the change affects. Cross-check the route owner against the service handler and the frontend routing configuration.

- Preserve specific routes ahead of broader prefixes. For example, the exact tickets endpoint under `/api/v1/users/me/tickets` belongs to events, while other user profile requests go to auth. Verify the upstream's expected path when editing `proxy_pass`.
- Preserve the hosted gateway's allowed origins, upstream certificate validation, internal-route restrictions, and stripping of client-supplied identity headers. Tracking URLs may contain credentials. Use log formats that omit query strings.
- Keep WebSocket upgrade headers and HTTP/1.1 forwarding on live routes. Check buffering and timeouts for chat SSE and verify that reconnecting clients can authenticate and receive events.
- From the repository root run `sh -n gateway/docker-entrypoint.d/15-ridersync-config.sh` for shell syntax. For proxy behavior run `python3 tests/render/realtime_smoke.py` against disposable Docker images. A successful gateway health response covers only that probe. Exercise the changed route through the proxy as well.
