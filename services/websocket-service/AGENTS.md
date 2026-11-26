# Realtime service

Run commands in `services/websocket-service`. Use `main.go` for the HTTP routes, `ingest.go` for WebSocket ingest, `handlers.go` for broadcast and stream handling, and `telemetry.go` and `locations.go` for delivery and retained state. Inspect the `proto/` wire contract when changing binary frames.

- Keep membership checks scoped to both rider and ride. Preserve credential expiry on open streams and consent checks for location fan-out. Never log bearer tokens or precise positions.
- Exercise disconnect, reconnect and explicit stop separately. Preserve sequence/revision ordering so delayed telemetry cannot resurrect a stopped position, and bound pending updates for slow clients.
- Validate both HTTP and WebSocket ingest paths when changing frame validation. Check [GPS](../gps-service/) and [platform](../platform/) consumers when modifying shared coordinates or delivery contracts.

Use the focused replay and stream-expiry tests for changes to these paths.

```sh
GOWORK=off go test -tags=nomsgpack -run 'TestSSEEndsAtCredentialExpiry|TestTelemetryAckCannotRemoveNewerUpdate' .
```

Run `GOWORK=off go test -race -tags=nomsgpack ./...` for the service suite. The real Kafka acknowledgment test requires `WS_KAFKA_TEST_BROKER` pointed at a disposable broker and otherwise skips. Report whether it ran when changing Kafka delivery.
