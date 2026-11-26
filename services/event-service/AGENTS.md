# Event service

Run commands in `services/event-service/` using the Go version in `go.mod`. Server wiring and configuration start in `cmd/server/`. HTTP handlers call `internal/application/`. Domain behavior lives in `internal/domain/`, with persistence and Kafka adapters in `internal/infrastructure/`.

- Apply event visibility and organizer checks on reads as well as writes. Exercise private or unlisted event access, attendee limits and cancellation when changing discovery or RSVP behavior.
- Preserve transaction boundaries around admission and inventory. Exercise concurrent requests for the last place, repeated RSVP or cancellation, and waitlist promotion. Keep event publication through the durable outbox consistent with the committed state.
- Add a numbered `*.up.sql` file in `migrations/` for schema changes. The embedded runner records checksums under an advisory lock. Keep existing migration contents stable and test against PostgreSQL with PostGIS.

Start with `GOWORK=off go test -p 1 -tags=nomsgpack ./internal/domain/...` for container-free domain tests. For RSVP concurrency run `GOWORK=off go test -p 1 -tags=nomsgpack ./tests -run '^TestRSVPConcurrency$'` with Docker. The module-wide CI command is `GOWORK=off go test -race -tags=nomsgpack ./...` and requires CGO and a C compiler on Linux.
