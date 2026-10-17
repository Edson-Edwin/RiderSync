import { describe, it, expect, vi } from 'vitest';
import { createRealtimeClock } from '../lib/realtimeClock';

const serverTime = Date.parse('2026-10-17T17:00:00Z');
function fixture(skew = 0) {
  let elapsed = 0;
  let wallShift = skew;
  const fetchClock = vi.fn(async () => ({ server_time: new Date(serverTime + elapsed).toISOString() }));
  const wallNow = () => serverTime + elapsed + wallShift;
  const clock = createRealtimeClock(fetchClock, { now: wallNow, monotonic: () => elapsed });
  return { clock, fetchClock, wallNow, advance: ms => { elapsed += ms; }, shiftWall: ms => { wallShift += ms; } };
}

describe('live location server clock', () => {
  it.each([-600000, 600000])('corrects a device clock skew of %d milliseconds', async skew => {
    const f = fixture(skew);
    const timestamp = await f.clock.timestampFor(new Date(f.wallNow()).toISOString());
    expect(Date.parse(timestamp)).toBe(serverTime);
    expect(f.fetchClock).toHaveBeenCalledOnce();
    f.advance(15000);
    expect(Date.parse(await f.clock.timestampFor(new Date(f.wallNow()).toISOString()))).toBe(serverTime + 15000);
    expect(f.fetchClock).toHaveBeenCalledOnce();
  });

  it('preserves the age of an old fix rather than making stale data fresh', async () => {
    const f = fixture(-600000);
    expect(Date.parse(await f.clock.timestampFor(new Date(f.wallNow() - 180000).toISOString()))).toBe(serverTime - 180000);
  });

  it('keeps a delayed stop older than a newer sharing session', async () => {
    const f = fixture(-600000);
    await f.clock.timestampFor(new Date(f.wallNow()).toISOString());
    const stop = f.clock.now();
    f.advance(100);
    const restart = await f.clock.timestampFor(new Date(f.wallNow()).toISOString());
    expect(Date.parse(restart)).toBeGreaterThan(Date.parse(stop));
    expect(Date.parse(stop)).toBe(serverTime);
  });

  it('resynchronizes after a wall clock change or a long suspension', async () => {
    const f = fixture();
    await f.clock.timestampFor(new Date(f.wallNow()).toISOString());
    f.shiftWall(-3600000);
    expect(Date.parse(await f.clock.timestampFor(new Date(f.wallNow()).toISOString()))).toBe(serverTime);
    expect(f.fetchClock).toHaveBeenCalledTimes(2);
    f.advance(120000);
    expect(Date.parse(await f.clock.timestampFor(new Date(f.wallNow()).toISOString()))).toBe(serverTime + 120000);
    expect(f.fetchClock).toHaveBeenCalledTimes(3);
  });

  it('supports an older server while its clock endpoint is rolling out', async () => {
    const f = fixture(-600000);
    f.fetchClock.mockRejectedValueOnce(Object.assign(new Error('Not found'), { status: 404 }));
    const original = new Date(f.wallNow()).toISOString();
    expect(await f.clock.timestampFor(original)).toBe(original);
    expect(Date.parse(await f.clock.timestampFor(original))).toBe(serverTime);
  });

  it('does not let an aborted session poison a new clock request', async () => {
    const f = fixture();
    let complete;
    f.fetchClock.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const controller = new AbortController();
    const old = f.clock.timestampFor(new Date(f.wallNow()).toISOString(), { signal: controller.signal });
    const rejected = expect(old).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    expect(Date.parse(await f.clock.timestampFor(new Date(f.wallNow()).toISOString()))).toBe(serverTime);
    complete({ server_time: '2000-01-01T00:00:00Z' });
    await rejected;
    expect(Date.parse(f.clock.now())).toBe(serverTime);
  });
});
