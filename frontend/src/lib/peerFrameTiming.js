// Disposable browser measurements only. The rider timestamps and elements
// exist for one frame. Retain only a bounded window of numeric durations.
const MAX_PENDING = 128;
const WINDOW = 512;

export function startPeerFrameTiming() {
  if (window.__RIDERSYNC_MEASURE_PEER_FRAMES__ !== true) return null;
  const pending = new Map();
  const samples = [];
  let frame = null, cursor = 0, negative = 0, superseded = 0, excluded = 0;

  const summary = () => {
    const sorted = [...samples].sort((a, b) => a - b);
    return {
      sampleCount: sorted.length, p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null,
      negative, superseded, excluded,
    };
  };
  window.riderSyncPeerFrameTiming = summary;

  // Called after the marker motion loop has scheduled its next update.
  // A frame callback is a scheduling observation, not a display timestamp.
  function flush() {
    frame = null;
    const now = Date.now();
    for (const [element, observedAt] of pending) {
      if (document.hidden || !element.isConnected || element.classList.contains('is-offline')) {
        excluded++;
        continue;
      }
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || box.right <= 0 || box.bottom <= 0 ||
          box.left >= window.innerWidth || box.top >= window.innerHeight) {
        excluded++;
        continue;
      }
      const elapsed = now - observedAt;
      if (elapsed < 0) { negative++; continue; }
      samples[cursor] = elapsed;
      cursor = (cursor + 1) % WINDOW;
    }
    pending.clear();
  }

  function cancel() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    excluded += pending.size;
    pending.clear();
  }

  return {
    queue(element, timestamp) {
      const observedAt = Date.parse(timestamp);
      if (!Number.isFinite(observedAt) || document.hidden) { excluded++; return; }
      if (pending.has(element)) superseded++;
      else if (pending.size >= MAX_PENDING) { excluded++; return; }
      pending.set(element, observedAt);
      if (frame === null) frame = requestAnimationFrame(flush);
    },
    cancel,
    close() {
      cancel();
      samples.length = 0;
      if (window.riderSyncPeerFrameTiming === summary) delete window.riderSyncPeerFrameTiming;
    },
  };
}
