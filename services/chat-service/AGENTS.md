# Chat service

Run commands in `services/chat-service`. Start at `main.go` for HTTP routes, `security.go` for ride membership, and `chat_handlers.go` for message and receipt operations. The [chat contract](../../docs/ride-chat.md) describes the states shown to riders.

- Derive sender identity from the verified bearer token. Recheck membership for history, writes, receipts and live updates. Preserve the distinction between a membership-service failure and a rider who has lost access.
- Keep memory and PostgreSQL behavior aligned. Use server sequence numbers for pagination and each user's clear boundary. Preserve idempotency on send retries and the intended recipient set captured at send time.
- Test delivery, read acknowledgments, and clearing independently. Cross-instance notifications wake clients that then read authorized data.

Run the server and tests from this directory with Node 20+ on PATH for local chat summaries. Keep the trained checkpoint in `summary/model.json` paired with its engine and verifier. The chat image includes Node and the model files.

This focused test covers the handler and membership checks.

```sh
GOWORK=off go test -tags=nomsgpack -run '^TestChatGroupAPIAndMembership$' .
```

For persistence or cross-instance changes, run `GOWORK=off go test -race -tags=nomsgpack ./...` with Docker available. PostgreSQL tests use Testcontainers or a disposable database supplied through `CHAT_TEST_DB_URL`.
