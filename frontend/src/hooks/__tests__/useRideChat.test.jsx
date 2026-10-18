import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import useRideChat from '../useRideChat';
import useChatDelivery from '../useChatDelivery';
import { ChatAPI } from '../../chatApi';

vi.mock('../../chatApi', () => ({ ChatAPI: { messages: vi.fn(), send: vi.fn(), receipts: vi.fn(), clear: vi.fn(), status: vi.fn(), inbox: vi.fn(), subscribe: vi.fn() } }));
const message = (id, sender = 'other') => ({ id, sequence: id, ride_id: 'ride', sender_id: sender, content: `Message ${id}`, timestamp: '2026-10-18T12:00:00Z', recipient_count: 1 });
const page = (messages = [], cutoff = '0') => ({ version: 2, ride_id: 'ride', messages, has_more: false, cleared_through: cutoff });
let events;
beforeEach(() => {
  vi.resetAllMocks();
  ChatAPI.messages.mockResolvedValue(page()); ChatAPI.status.mockResolvedValue([]); ChatAPI.receipts.mockResolvedValue({ updated: 1 }); ChatAPI.inbox.mockResolvedValue({ messages: [], next_page: 0 });
  ChatAPI.subscribe.mockImplementation((_, callbacks) => { events = callbacks; return vi.fn(); });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('ride chat session boundaries and acknowledgement', () => {
  it('acknowledges delivery, and reads only when explicitly visible in a focused chat', async () => {
    ChatAPI.messages.mockResolvedValue(page([message('1')]));
    const { result, unmount } = renderHook(() => useRideChat('ride', 'me'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(ChatAPI.receipts).toHaveBeenCalledWith('ride', ['1'], 'delivered', expect.any(AbortSignal)));
    expect(ChatAPI.receipts.mock.calls.some(call => call[2] === 'read')).toBe(false);
    act(() => result.current.acknowledgeRead(['1']));
    await waitFor(() => expect(ChatAPI.receipts).toHaveBeenCalledWith('ride', ['1'], 'read', expect.any(AbortSignal)));
    unmount();
  });
  it('does not mark queued messages read after losing focus', async () => {
    const { result, unmount } = renderHook(() => useRideChat('ride', 'me'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    document.hasFocus.mockReturnValue(false);
    act(() => result.current.acknowledgeRead(['1']));
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(ChatAPI.receipts).not.toHaveBeenCalled(); unmount();
  });
  it('coalesces events during a refresh without dropping the update', async () => {
    let finish;
    ChatAPI.messages.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValue(page([message('2')]));
    const { result, unmount } = renderHook(() => useRideChat('ride', 'me'));
    act(() => events.onUpdate());
    await act(async () => finish(page([message('1')])));
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['1', '2'])); unmount();
  });
  it('retries the same send key and removes a lost-response retry found in history', async () => {
    const { result, unmount } = renderHook(() => useRideChat('ride', 'me'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    ChatAPI.send.mockRejectedValueOnce(new Error('Timed out'));
    await act(async () => { await result.current.send('Hello'); });
    const key = result.current.outbox[0].key;
    ChatAPI.send.mockResolvedValueOnce({ ...message('1', 'me'), content: 'Hello', client_id: key });
    await act(async () => { await result.current.send('Hello', key); });
    expect(ChatAPI.send.mock.calls.map(call => call[2])).toEqual([key, key]);
    expect(result.current.messages).toHaveLength(1); expect(result.current.outbox).toHaveLength(0); unmount();
  });
  it('never restores an old fetch after personal clear', async () => {
    ChatAPI.messages.mockResolvedValue(page([message('1')]));
    const { result, unmount } = renderHook(() => useRideChat('ride', 'me'));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    let finish;
    ChatAPI.messages.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValue(page([message('2')], '1'));
    act(() => events.onUpdate());
    ChatAPI.clear.mockResolvedValue({ cleared_through: '1' });
    await act(async () => { await result.current.clear('1'); });
    await act(async () => finish(page([message('1')])));
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['2'])); unmount();
  });
  it('disables sending against an older backend and after membership is revoked', async () => {
    ChatAPI.messages.mockResolvedValue({ messages: [] });
    const { result, unmount } = renderHook(() => useRideChat('ride', 'me'));
    await waitFor(() => expect(result.current.error).toContain('updated'));
    await act(async () => { expect(await result.current.send('No')).toBe(false); });
    expect(ChatAPI.send).not.toHaveBeenCalled();
    act(() => events.onDenied()); expect(result.current.denied).toBe(true); unmount();
  });
  it('aborts outstanding work when leaving the ride', async () => {
    ChatAPI.messages.mockImplementation(() => new Promise(() => {}));
    const { unmount } = renderHook(() => useRideChat('ride', 'me'));
    const signal = ChatAPI.messages.mock.calls[0][1].signal;
    unmount(); expect(signal.aborted).toBe(true);
  });
});
describe('app delivery across pages', () => {
  it('acknowledges received inbox messages without marking them read, and aborts on logout', async () => {
    ChatAPI.inbox.mockResolvedValue({ messages: [message('1'), message('2', 'me')], next_page: 0 });
    const { unmount } = renderHook(() => useChatDelivery('me'));
    await waitFor(() => expect(ChatAPI.receipts).toHaveBeenCalledWith('ride', ['1'], 'delivered', expect.any(AbortSignal)));
    const signal = ChatAPI.inbox.mock.calls[0][1]; unmount(); expect(signal.aborted).toBe(true);
    expect(ChatAPI.receipts).toHaveBeenCalledTimes(1);
  });
});
