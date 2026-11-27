import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatAPI } from '../chatApi';
import { apiFetch } from '../api';
vi.mock('../api', () => ({ apiFetch: vi.fn(), getAuthToken: () => 'current-private-token', APIError: class extends Error { constructor(message, status) { super(message); this.status = status; } } }));
beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('authenticated chat stream and API transport', () => {
  it('uses headers for JWTs, parses split events, and cancels on leave', async () => {
    let source;
    const stream = new ReadableStream({ start(controller) { source = controller; } });
    const fetch = vi.fn().mockResolvedValue(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetch);
    const onUpdate = vi.fn(), onState = vi.fn();
    const close = ChatAPI.subscribe('ride/one', { onUpdate, onState });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch.mock.calls[0][0]).not.toContain('private-token');
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer current-private-token');
    source.enqueue(new TextEncoder().encode('event: up'));
    source.enqueue(new TextEncoder().encode('date\ndata: {}\n\n: heartbeat\n\n'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onUpdate).toHaveBeenCalledTimes(2); expect(onState).toHaveBeenCalledWith('live');
    close(); expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });
  it('stops for revoked membership and never retries with expired URL credentials', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 403 })); vi.stubGlobal('fetch', fetch);
    const onDenied = vi.fn(), close = ChatAPI.subscribe('ride', { onDenied });
    await vi.advanceTimersByTimeAsync(60000);
    expect(onDenied).toHaveBeenCalledOnce(); expect(fetch).toHaveBeenCalledOnce(); close();
  });
  it('refreshes expired authentication through the normal session path before reconnecting', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 401 })).mockResolvedValue(new Response('{}', { status: 403 })); vi.stubGlobal('fetch', fetch);
    apiFetch.mockResolvedValue({ messages: [] });
    const close = ChatAPI.subscribe('ride', {});
    await vi.advanceTimersByTimeAsync(1500);
    expect(apiFetch).toHaveBeenCalledWith('/chat/messages?ride_id=ride', expect.objectContaining({ timeout: 12000 }));
    expect(fetch).toHaveBeenCalledTimes(2); close();
  });
  it('falls back and reconnects when a proxy returns HTML instead of a stream', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>fallback</html>', { headers: { 'content-type': 'text/html' } })));
    const onState = vi.fn(), close = ChatAPI.subscribe('ride', { onState });
    await vi.advanceTimersByTimeAsync(0);
    expect(onState).toHaveBeenCalledWith('reconnecting');
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(2); close();
  });
  it('summarizes through the authenticated history endpoint without posting a receipt', async () => {
    const signal = new AbortController().signal;
    await ChatAPI.summary('ride/one', 'unread', signal);
    expect(apiFetch).toHaveBeenCalledWith('/chat/messages?ride_id=ride%2Fone&summary=unread&scope=unread_snapshot',
      { signal, cache: 'no-store', timeout: 12000 });
    await ChatAPI.summary('ride/one', 'recent', signal, 'snapshot');
    expect(apiFetch).toHaveBeenLastCalledWith('/chat/messages?ride_id=ride%2Fone&summary=recent&known_snapshot=snapshot',
      { signal, cache: 'no-store', timeout: 12000 });
  });
  it('uses a stable idempotency key and explicit clear boundary', async () => {
    await ChatAPI.send('ride', 'Hello', 'same-key');
    expect(apiFetch).toHaveBeenCalledWith('/chat/messages', expect.objectContaining({ headers: { 'Idempotency-Key': 'same-key' }, body: JSON.stringify({ ride_id: 'ride', content: 'Hello' }) }));
    await ChatAPI.clear('ride', '9007199254740993');
    expect(apiFetch).toHaveBeenCalledWith('/chat/clear', expect.objectContaining({ body: JSON.stringify({ ride_id: 'ride', through_sequence: '9007199254740993' }) }));
  });
});
