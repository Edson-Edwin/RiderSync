import { describe, it, expect } from 'vitest';
import { mergeChatMessages, messageReceipt } from '../lib/chatModel';

describe('group message truth and history ordering', () => {
  it('requires every intended recipient for double ticks and blue ticks', () => {
    const m = { recipient_count: 2, delivered_count: 1, read_count: 1 };
    expect(messageReceipt(m).state).toBe('sent');
    expect(messageReceipt({ ...m, delivered_count: 2 }).state).toBe('delivered');
    expect(messageReceipt({ ...m, delivered_count: 2, read_count: 2 }).state).toBe('read');
    expect(messageReceipt({ recipient_count: 0 }).state).toBe('sent');
  });
  it('merges retries, keeps receipts monotonic, and handles sequences beyond JS integer precision', () => {
    const first = { id: 'one', sequence: '9007199254740992', delivered_count: 2, read_count: 1, read_by_me: true };
    const second = { id: 'two', sequence: '9007199254740993' };
    const merged = mergeChatMessages([second, first], [{ ...first, delivered_count: 0, read_count: 0, read_by_me: false }]);
    expect(merged.map(m => m.id)).toEqual(['one', 'two']);
    expect(merged[0]).toMatchObject({ delivered_count: 2, read_count: 1, read_by_me: true });
    expect(mergeChatMessages(merged, [first], first.sequence)).toEqual([second]);
  });
});
