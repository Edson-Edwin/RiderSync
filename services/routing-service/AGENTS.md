# Routing service

Run commands in `services/routing-service`. Check the handlers and middleware in `main.go` for route calculation, geocoding, cache behavior, request limits and the metrics endpoint. Review gateway configuration for the deployment being changed because hosted routing may pass through the ride service.

- Preserve the public preview and protected metrics contracts. Keep origin and rate-limit decisions consistent with the configured proxy trust.
- Validate waypoint order and coordinates. Cache route results by the inputs that affect their meaning, including profile. Clearly identify estimates when a provider cannot supply a road route. Keep turn instructions linked to the corresponding legs.
- Propagate request cancellation to upstream providers. Use fixture upstreams for repeatable tests and field evidence for road quality claims.

```sh
GOWORK=off go test -tags=nomsgpack -run 'TestRoutingPublicPreviewAndProtectedAuthentication|TestHandleHealth' .
```

Run `GOWORK=off go test -race -tags=nomsgpack ./...` with Docker for the Redis Testcontainers integration tests in `integration_test.go`.
