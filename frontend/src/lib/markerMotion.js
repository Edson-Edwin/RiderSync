import { prefersReducedMotion } from './motion';

// One frame loop for all moving riders, with no React render per frame.
// Interpolate only toward a received fix; never extrapolate a rider's position.
export function createMarkerMotion() {
  const moving = new Map();
  let frame = null;
  const finish = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    moving.forEach(({ to }, marker) => marker.setLngLat(to));
    moving.clear();
  };
  const tick = now => {
    frame = null;
    if (document.hidden || prefersReducedMotion()) { finish(); return; }
    moving.forEach(({ from, to, start, duration }, marker) => {
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      const eased = 1 - (1 - progress) ** 3;
      marker.setLngLat(progress === 1 ? to : [from.lng + (to[0] - from.lng) * eased, from.lat + (to[1] - from.lat) * eased]);
      if (progress === 1) moving.delete(marker);
    });
    if (moving.size) frame = requestAnimationFrame(tick);
  };
  return {
    move(marker, to, duration = 600) {
      moving.delete(marker);
      const from = marker.getLngLat();
      const distance = Math.hypot((to[0] - from.lng) * Math.cos(from.lat * Math.PI / 180), to[1] - from.lat) * 111320;
      // Reconnected or discontinuous fixes should immediately show the known location.
      if (document.hidden || prefersReducedMotion() || distance > 1000 || distance < 0.1) {
        marker.setLngLat(to);
        return;
      }
      moving.set(marker, { from, to, start: performance.now(), duration });
      if (frame === null) frame = requestAnimationFrame(tick);
    },
    remove(marker) {
      moving.delete(marker);
      if (!moving.size && frame !== null) { cancelAnimationFrame(frame); frame = null; }
    },
    finish,
    clear() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      moving.clear();
    },
  };
}
