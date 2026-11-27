# Ride group chat

Accepted ride members and the creator can open **Ride group chat** from ride details, or `/rides/:rideId/chat`. Invited, rejected, departed, and anonymous users cannot read/send/acknowledge/clear messages. The chat service verifies membership with the ride service for each operation.

## Message states

- Clock: sending; no server confirmation yet.
- Single grey tick: saved on the chat server.
- Double grey ticks: every intended recipient's signed-in foreground app received the message. The app can be on a different page.
- Double blue ticks: every intended recipient viewed the message in a visible, focused chat. Scrolled-off and background messages are not marked read.
- Explicit failed state: retry preserves the original idempotency key so a lost response cannot create another message.

Intended recipients are the other accepted members at send time. New members do not change old receipt totals; a recipient who stays offline or leaves before receiving/reading prevents the corresponding all-recipient state. A message with no other recipients stays single-ticked. Tooltips include delivered/read counts. These states are server acknowledgements, not claims about push notifications or an offline phone. The web app does not yet provide native background push delivery.

Each message shows its server timestamp in the viewer's local time and its verified sender. The server ignores client-supplied sender identities/timestamps. React renders message content as plain text. Messages are limited to 2048 UTF-8 bytes.

**Clear chat for me** persists a per-user, per-ride sequence boundary. It clears that user's history on their devices, retains everyone else's messages, and preserves messages after the boundary captured when the confirmation opens. Clear is monotonic, and retries cannot clear future messages accidentally.

## Chat summaries

From Messages, a rider can summarize unread messages without entering the conversation. In the group chat, a rider can summarize the most recent messages, including messages already read. Expand a highlight or task to see its source messages and their authors. A correction can cite both the original meeting point and its replacement. A task can show the requested owner, an explicit deadline and a later acceptance. Missing context can leave an owner or deadline unresolved.

The chat service runs the RiderSync-specific trained classifier and evidence verifier from the supplied Threadnote model locally. It shares the same active checkpoint as the web unread summarizer (`aa87ca4621a1c9bcf65ade8137876c7bc5951f51cff7e9b925f132c11c607016`). Summaries are generated on demand. The inputs are group chat messages visible to the signed-in rider. Generating or expanding a summary writes no read receipts. Viewing messages in the regular chat follows the usual receipt rules.

Use `GET /api/v1/chat/messages?ride_id=…&summary=recent` for the latest 100 visible messages at most. Use `summary=unread` for that rider's unread recipient records after their clear boundary, up to 256 messages. The service returns a limit error if the unread set is larger. A summary includes the scope, message count, verification result, highlights, tasks and cited messages. A review flag asks the rider to check the conversation for ambiguous details. An otherwise clear task or correction can still carry supporting messages in that result. A failed evidence check suppresses all generated claims. An empty selection and a conversation with no confidently identified highlights have separate UI states.

While the summary is open, a client can return its opaque `snapshot_id` in `known_snapshot`. The service checks membership and computes the current snapshot before reporting it unchanged. Edits to the visible input, a different scope, a history clear or a change to the unread set invalidate the prior snapshot. Deploying the chat image supplies Node and the packaged model. When running the Go service directly from its directory, install Node 20 or newer on the same host.

## Transport and storage

The frontend uses `VITE_CHAT_API_URL` (same `/api/v1/chat` service routing as existing APIs). Live updates use authenticated fetch SSE; JWTs are in authorization headers, not URLs. A small coalescing event hub and PostgreSQL `LISTEN/NOTIFY` wake readers across chat instances. Notifications contain only a ride ID; history reads and membership checks stay in HTTP endpoints. Heartbeats check continued membership, stalled streams reconnect, and foreground reconciliation polls recover missed events (2 seconds while reconnecting, 5 seconds with a live stream). Delivery inbox reconciliation runs every 5 seconds while the app is visible. This is not a zero-latency or always-online guarantee.

The database pool remains limited to 2 connections; the listener uses 1 dedicated connection per chat instance. Deployments need PostgreSQL connection capacity for all instances. Receipt writes notify only when a state actually advances. Room writes and clear operations use a transaction-scoped advisory lock; sequence pagination avoids omissions when timestamps tie. History is paged 50 messages at a time and receipts/inbox batches are limited to 100.

The existing startup migration adds message sequences/sender names, recipient receipts, clear boundaries, and indexes in `chat_schema` under the schema migration lock. Old messages remain visible but have no historical recipient/receipt snapshot and therefore never acquire false blue ticks. Hosted service startup requires `DB_URL` with verified TLS; in-memory development storage is bounded and ephemeral.

## Rollout and verification

Deploy the updated chat service before the frontend. The frontend checks chat contract `version: 2` before enabling sending. Ensure `VITE_CHAT_API_URL`, `RIDE_SERVICE_URL`, public JWT verification keys, allowed frontend origin, and database TLS configuration match the environment. Proxies must allow unbuffered SSE; repository Nginx configurations support it. No new paid infrastructure is required. Free sleeping services can still introduce startup delays.

Verification includes real PostgreSQL race tests for receipts, clear boundaries, pagination and concurrent retries, transport/session unit tests, mobile Chromium/WebKit browser tests, and the hybrid deployment smoke test against actual chat/auth/ride Docker images. The smoke test verifies accepted-member access, authenticated SSE, receipts and personal clear persistence after restart. CI runs these on affected changes. Changes pushed to `microservices` do not by themselves establish that production has deployed them.
