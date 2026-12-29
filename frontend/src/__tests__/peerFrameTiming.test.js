import { afterEach, expect, it, vi } from 'vitest';
import { startPeerFrameTiming } from '../lib/peerFrameTiming';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete window.__RIDERSYNC_MEASURE_PEER_FRAMES__;
  delete window.riderSyncPeerFrameTiming;
});

it('is inert until a measurement is explicitly requested', () => {
  expect(startPeerFrameTiming()).toBeNull();
  expect(window.riderSyncPeerFrameTiming).toBeUndefined();
});

it('keeps aggregate durations only, coalesces by marker and releases the frame on teardown', () => {
  vi.useFakeTimers();
  const frames = new Map();
  vi.stubGlobal('requestAnimationFrame', callback => { frames.set(1, callback); return 1; });
  vi.stubGlobal('cancelAnimationFrame', id => frames.delete(id));
  window.__RIDERSYNC_MEASURE_PEER_FRAMES__ = true;
  const timing = startPeerFrameTiming();
  const marker = () => ({
    isConnected: true, classList: { contains: () => false },
    getBoundingClientRect: () => ({ width: 32, height: 32, left: 10, right: 42, top: 10, bottom: 42 }),
  });
  const ago = ms => new Date(Date.now() - ms).toISOString();
  const peer = marker();
  timing.queue(peer, ago(500));
  timing.queue(peer, ago(230));
  timing.queue(marker(), ago(-50));
  timing.queue({ ...marker(), isConnected: false }, ago(300));
  timing.queue({ ...marker(), getBoundingClientRect: () => ({}) }, ago(300));
  expect(window.riderSyncPeerFrameTiming().sampleCount).toBe(0);
  frames.get(1)();
  expect(window.riderSyncPeerFrameTiming()).toEqual({
    sampleCount: 1, p95Ms: 230, negative: 1, superseded: 1, excluded: 2,
  });
  for (let batch = 0; batch < 5; batch++) {
    for (let n = 0; n < 150; n++) timing.queue(marker(), ago(n));
    frames.get(1)();
  }
  expect(window.riderSyncPeerFrameTiming()).toMatchObject({ sampleCount: 512, p95Ms: 121, excluded: 112 });
  timing.queue(peer, ago(10));
  timing.close();
  expect(window.riderSyncPeerFrameTiming).toBeUndefined();
  expect(frames.size).toBe(0);
});
