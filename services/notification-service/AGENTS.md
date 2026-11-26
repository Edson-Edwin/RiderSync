# Notification service

Run commands in `services/notification-service`. `main.go` consumes Kafka records, retries delivery and publishes failed records to the dead-letter topic. `email.go` handles HTTPS email submission and derives a stable provider idempotency key from the message identity.

- Preserve that key across broker replay. Commit a processed record after successful handling or successful dead-letter publication. An unavailable dead-letter writer must leave the original offset uncommitted.
- Discard expired credentials before delivery. Keep OTPs, reset tokens, recipient addresses and provider credentials out of logs and test reports. Treat dead-letter payloads as sensitive.
- Use local test providers for replay, provider failure, and duplicate responses. Hosted HTTPS delivery uses the sender and provider key configured for that environment. Provider acceptance and a recipient receiving an email are separate observations.

```sh
GOWORK=off go test -tags=nomsgpack -run 'TestHTTPSDeliveryAndReplayKey|TestExpiredCredentialIsNotSent' .
```

Run `GOWORK=off go test -race -tags=nomsgpack ./...` for the service suite. Use synthetic recipients when exercising a configured staging provider.
