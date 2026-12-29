---
tags: [chat, unread, summary, receipts, blue-ticks, privacy]
---
# Chat and unread receipts

**Who owns it?** The web client reads history and sends receipt updates through separate calls. The Go chat service checks ride access and records delivery, read state, and each user's history-clear boundary. Accepted members at send time determine the recipient set for that message.

**How to interpret a tick.** A saved message gets one tick. Double grey ticks mean all intended recipients acknowledged delivery. Double blue ticks mean all acknowledged viewing it. A background delivery can advance delivery state. Viewing a visible message in a focused chat can advance read state. Clearing history affects the requesting rider's view.

**Diagnostic for unread summaries.** Use two accounts in a private ride. Have the sender send a fresh message, then have the recipient open the summary without viewing the message in the chat. Inspect the sender's receipt state immediately and after the next client refresh. Finally open the actual message as a positive control. This checks a side effect that a correct-looking summary alone cannot reveal. In a checkout with the summary feature, trace the snapshot read and receipt write independently.

If one account still sees data after leaving, trace membership enforcement on the service and stale state on the client. For routing issues see [Request routing](Request-routing.md).

Local Compose now uses a dedicated PostgreSQL database for live and full chat. The [upgrade guide](../local-persistence.adoc) covers old local volumes. A process health check cannot establish persistence. Verify database readiness and repeat the same send after replacing the container. The recipient's read state and each user's clear boundary must survive.

## Evidence

- [Persistent chat readiness](../../services/chat-service/postgres.go) `func databaseReady`

- [Web chat calls](../../frontend/src/chatApi.js) `/chat/receipts`
- [Group access test](../../services/chat-service/chat_handlers_test.go) `TestChatGroupAPIAndMembership`
- [Chat contract](../ride-chat.md) `Clear chat for me`
