# GPS service

Run commands in `services/gps-service`. HTTP entry points live in `main.go`, request authorization in `security.go`, and position indexing and storage in `grid.go` and `shared_positions.go`. The service also consumes telemetry in Kafka mode.

- Check request identity and ride access before ingest or lookup. Preserve sharing authorization wherever a location is published or returned. Keep precise rider locations out of logs.
- Coordinate changes to shared position keys, time ordering, expiry, and stop handling with the [platform library](../platform/) and [realtime service](../websocket-service/). A delayed fix must respect a recorded stop.
- Preserve the save-before-commit ordering in Kafka mode. Exercise reader restarts and bounded spatial indexes when changing storage.

The spatial and delivery regression tests can run independently of the full suite.

```sh
GOWORK=off go test -tags=nomsgpack -run 'TestSpatialGrid|TestGPSCommitsOnlyAfterSave' .
```

Run `GOWORK=off go test -race -tags=nomsgpack ./...` for concurrent moves and shared-state behavior. Several tests start loopback HTTP or Redis test servers.
