import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createMarkerMotion } from '../lib/markerMotion';

describe('live marker motion', () => {
  let now;
  let frames;
  let reduced;
  let motion;
  const marker = () => {
    let position = { lng: 76, lat: 9 };
    return {
      getLngLat: () => ({ ...position }),
      setLngLat: vi.fn(([lng, lat]) => { position = { lng, lat }; }),
    };
  };
  const advance = time => {
    now = time;
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(callback => callback(now));
  };
  beforeEach(() => {
    now = 0;
    frames = new Map();
    reduced = false;
    let id = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.stubGlobal('requestAnimationFrame', callback => { frames.set(++id, callback); return id; });
    vi.stubGlobal('cancelAnimationFrame', id => frames.delete(id));
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
    motion = createMarkerMotion();
  });
  afterEach(() => { motion.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('moves multiple riders in one frame loop and stops at the received fix', () => {
    const first = marker();
    const second = marker();
    motion.move(first, [76.001, 9.001]);
    motion.move(second, [76.002, 9.002]);
    expect(frames.size).toBe(1);
    advance(300);
    expect(first.getLngLat().lng).toBeGreaterThan(76);
    expect(first.getLngLat().lng).toBeLessThan(76.001);
    advance(600);
    expect(first.getLngLat()).toEqual({ lng: 76.001, lat: 9.001 });
    expect(second.getLngLat()).toEqual({ lng: 76.002, lat: 9.002 });
    expect(frames.size).toBe(0);
  });

  it('retargets from the visible position when another fix arrives mid-animation', () => {
    const rider = marker();
    motion.move(rider, [76.001, 9]);
    advance(200);
    const visible = rider.getLngLat();
    motion.move(rider, [76.002, 9]);
    expect(rider.getLngLat()).toEqual(visible);
    advance(800);
    expect(rider.getLngLat()).toEqual({ lng: 76.002, lat: 9 });
    expect(frames.size).toBe(0);
  });

  it('does not keep animating removed riders or after leaving the map', () => {
    const rider = marker();
    motion.move(rider, [76.001, 9]);
    motion.remove(rider);
    advance(600);
    expect(rider.setLngLat).not.toHaveBeenCalled();
    motion.move(rider, [76.001, 9]);
    motion.clear();
    expect(frames.size).toBe(0);
  });

  it('snaps discontinuities and respects reduced motion and background suspension', () => {
    const rider = marker();
    motion.move(rider, [77, 10]);
    expect(rider.getLngLat()).toEqual({ lng: 77, lat: 10 });
    expect(frames.size).toBe(0);
    reduced = true;
    motion.move(rider, [77.001, 10]);
    expect(frames.size).toBe(0);
    reduced = false;
    motion.move(rider, [77.002, 10]);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    advance(100);
    expect(rider.getLngLat()).toEqual({ lng: 77.002, lat: 10 });
    expect(frames.size).toBe(0);
  });
});
