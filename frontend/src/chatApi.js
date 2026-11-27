import { apiFetch, getAuthToken, APIError } from './api';
import { createApiRouter } from './apiRouting';
const resolve = createApiRouter(import.meta.env);
const rideQuery = rideId => `ride_id=${encodeURIComponent(rideId)}`;
export const ChatAPI = {
  conversations: (page = 0, signal) => apiFetch(`/chat/conversations?page=${page}`, { signal, timeout: 12000 }),
  messages: (rideId, { before, signal, query, pinned, unreadSnapshot } = {}) => apiFetch(`/chat/messages?${rideQuery(rideId)}${unreadSnapshot ? '&scope=unread_snapshot' : ''}${before ? `&before_sequence=${encodeURIComponent(before)}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}${pinned ? '&pinned=true' : ''}`, { signal, timeout: 12000 }),
  summary: (rideId, scope, signal, snapshotId) => {
    // Earlier servers understand the unread snapshot but ignore the summary parameter.
    const query = new URLSearchParams({ ride_id: rideId, summary: scope });
    if (snapshotId) query.set('known_snapshot', snapshotId);
    if (scope === 'unread') query.set('scope', 'unread_snapshot');
    return apiFetch(`/chat/messages?${query}`, { signal, cache: 'no-store', timeout: 12000 });
  },
  send: (rideId, content, key, signal, metadata) => apiFetch('/chat/messages', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ ride_id: rideId, content, ...(metadata && { metadata }) }), signal, timeout: 20000 }),
  action: (rideId, messageId, action, enabled, emoji) => apiFetch('/chat/actions', { method: 'POST', body: JSON.stringify({ ride_id: rideId, message_id: messageId, action, enabled, emoji }) }),
  receipts: (rideId, ids, state, signal) => apiFetch('/chat/receipts', { method: 'POST', body: JSON.stringify({ ride_id: rideId, message_ids: ids, state }), signal, timeout: 10000 }),
  status: (rideId, ids, signal) => apiFetch(`/chat/receipts?${rideQuery(rideId)}&${ids.map(id => `message_id=${encodeURIComponent(id)}`).join('&')}`, { signal, timeout: 10000 }),
  clear: (rideId, through, signal) => apiFetch('/chat/clear', { method: 'POST', body: JSON.stringify({ ride_id: rideId, through_sequence: String(through) }), signal, timeout: 12000 }),
  inbox: (page, signal) => apiFetch(`/chat/inbox?page=${page}`, { signal, timeout: 12000 }),
  subscribe: (rideId, { onUpdate, onState, onDenied }) => {
    const controller = new AbortController();
    let retry, closed = false, delay = 1000;
    const connect = async () => {
      const attempt = new AbortController();
      const abort = () => attempt.abort();
      controller.signal.addEventListener('abort', abort, { once: true });
      let watchdog = setTimeout(abort, 12000);
      const heartbeat = () => { clearTimeout(watchdog); watchdog = setTimeout(abort, 45000); };
      try {
        const target = resolve(`/chat/events?${rideQuery(rideId)}`);
        const response = await fetch(target.url, { headers: { Accept: 'text/event-stream', Authorization: `Bearer ${getAuthToken() || ''}` }, credentials: target.split ? 'omit' : 'same-origin', signal: attempt.signal });
        if (closed) { await response.body?.cancel(); return; }
        if (response.status === 401) {
          await response.body?.cancel();
          // Refresh through the same authenticated API path as other requests.
          await ChatAPI.messages(rideId, { signal: controller.signal });
          throw new APIError('Reconnecting chat', 401);
        }
        if (response.status === 403) { await response.body?.cancel(); closed = true; onDenied?.(); return; }
        if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) { await response.body?.cancel(); throw new Error('Live chat stream unavailable'); }
        heartbeat();
        delay = 1000; onState?.('live'); onUpdate?.();
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let buffer = '';
        try {
          while (!closed) {
            const { done, value } = await reader.read();
            if (done) break;
            heartbeat();
            buffer += decoder.decode(value, { stream: true });
            if (buffer.length > 16384) throw new Error('Invalid chat stream');
            let boundary;
            while ((boundary = buffer.indexOf('\n\n')) !== -1) {
              const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
              if (event.includes('event: update')) onUpdate?.();
            }
          }
        } finally { await reader.cancel().catch(() => {}); }
      } catch (error) { if (closed || controller.signal.aborted) return; }
      finally { clearTimeout(watchdog); controller.signal.removeEventListener('abort', abort); attempt.abort(); }
      if (!closed) { onState?.('reconnecting'); retry = setTimeout(connect, delay); delay = Math.min(delay * 2, 15000); }
    };
    void connect();
    return () => { closed = true; clearTimeout(retry); controller.abort(); };
  },
};
