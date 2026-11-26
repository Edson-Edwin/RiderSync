# Shared Go platform library

Run commands in `services/platform`. This module supplies Kafka and Redis configuration, HTTP origin handling and retry helpers in `config.go`, plus shared GPS persistence in `gps.go`. Service modules reference it through a local Go module replacement.

- Check downstream callers before changing exported types, environment variables, stored Redis keys or serialization. GPS and realtime share the position format. Chat and notification also import platform helpers.
- Preserve fail-closed TLS settings for hosted transports, explicit CORS origins and context cancellation during sleep and commit retries. Keep connection credentials out of diagnostic text.
- Run the module tests and then the affected consumers' tests. An exported contract can compile in this module while breaking a caller.

```sh
GOWORK=off go test -race -tags=nomsgpack ./...
rg -l 'github.com/ridersync/platform' ../ --glob 'go.mod'
```

Use `config_test.go` for transport, CORS and cancellation regressions. For shared GPS changes, run the GPS and realtime service suites that exercise Redis-backed state.
