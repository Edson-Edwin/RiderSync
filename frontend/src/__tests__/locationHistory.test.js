import { describe, it, expect, vi } from 'vitest';
import { createLocationHistoryWriter } from '../lib/locationHistory';

const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('bounded location snapshot writes', () => {
  it('writes the newest exact point after a slow write without overlapping requests', async () => {
    let finish;
    const write = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue({});
    const writer = createLocationHistoryWriter(write);
    const first = { rideId: 'ride-one', latitude: 9.123456789012, longitude: 76.123456789012, timestamp: '2026-10-18T04:00:00.000Z' };
    const newest = { ...first, latitude: 9.123456789999, timestamp: '2026-10-18T04:00:02.000Z' };
    writer.enqueue(first);
    for (let i = 0; i < 100; i++) writer.enqueue({ ...first, latitude: 10 + i });
    writer.enqueue(newest);
    expect(write).toHaveBeenCalledTimes(1);
    finish();
    await settle();
    expect(write.mock.calls.map(([point]) => point)).toEqual([first, newest]);
    writer.close();
  });

  it('discards queued work when the sharing session ends', async () => {
    const controller = new AbortController();
    let finish;
    const write = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const writer = createLocationHistoryWriter(write, { signal: controller.signal });
    writer.enqueue({ rideId: 'old-ride', latitude: 9 });
    writer.enqueue({ rideId: 'old-ride', latitude: 10 });
    controller.abort();
    finish();
    await settle();
    writer.enqueue({ rideId: 'old-ride', latitude: 11 });
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('continues with the newest point after a failed write and isolates other rides', async () => {
    let fail;
    const errors = vi.fn();
    const write = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; })).mockResolvedValue({});
    const one = createLocationHistoryWriter(write, { onError: errors });
    const otherWrite = vi.fn().mockResolvedValue({});
    const two = createLocationHistoryWriter(otherWrite);
    one.enqueue('old');
    one.enqueue('newest');
    two.enqueue('other ride');
    expect(otherWrite).toHaveBeenCalledWith('other ride');
    fail(new Error('Database unavailable'));
    await settle();
    expect(errors).toHaveBeenCalledOnce();
    expect(write).toHaveBeenLastCalledWith('newest');
    one.close(); two.close();
  });
});
