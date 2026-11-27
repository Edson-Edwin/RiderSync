---
tags: [chat, unread, summary, receipts, blue-ticks, privacy]
---
# Chat and unread receipts

**Who owns it?** The web client reads history and sends receipt updates through separate calls. The Go chat service checks ride access and records delivery, read state, and each user's history-clear boundary. Accepted members at send time determine the recipient set for that message.

**How to interpret a tick.** A saved message gets one tick. Double grey ticks mean all intended recipients acknowledged delivery. Double blue ticks mean all acknowledged viewing it. A background delivery can advance delivery state. Viewing a visible message in a focused chat can advance read state. Clearing history affects the requesting rider's view.

**Diagnostic for unread summaries.** Use two accounts in a private ride. Have the sender send a fresh message, then have the recipient open the summary without viewing the message in the chat. Inspect the sender's receipt state immediately and after the next client refresh. Finally open the actual message as a positive control. This checks a side effect that a correct-looking summary alone cannot reveal. The summary handler reads the authorized snapshot independently of the receipt handler. Recent mode includes already-read messages after the rider’s clear boundary. Unread mode uses the rider’s recipient rows. Verify that a known snapshot token also stops yielding data after membership is revoked.

A connected chat stream checks membership on activity and every 15 seconds while idle. Under a responsive membership service, the two-session regression observed disconnection on the next event and within one idle poll. Disconnected or exported local data has a separate lifecycle. See [security and accessibility](../security-and-accessibility.md). For routing issues see [Request routing](Request-routing.md).

## Evidence

- [Verified ride chat summary](../../services/chat-service/chat_summary.go) `writeChatSummary`
- [Packaged chat summary through the gateway](../../tests/render/realtime_smoke.py) `verify_chat_summary`
- [Open stream regression](../../services/chat-service/stream_revocation_test.go) `TestOpenChatStreamClosesAfterRevocation`

- [Web chat calls](../../frontend/src/chatApi.js) `/chat/receipts`
- [Group access test](../../services/chat-service/chat_handlers_test.go) `TestChatGroupAPIAndMembership`
- [Chat contract](../ride-chat.md) `Clear chat for me`
