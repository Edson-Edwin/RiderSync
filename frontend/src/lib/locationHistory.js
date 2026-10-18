// Snapshots store the latest point, not a GPS trail. Keep one write in flight
// and one newest pending point so a slow database cannot queue an old journey.
export function createLocationHistoryWriter(write, { signal, onError = () => {} } = {}) {
  let pending = null;
  let running = false;
  let closed = false;
  const close = () => {
    closed = true;
    pending = null;
    signal?.removeEventListener('abort', close);
  };
  const drain = async () => {
    try {
      while (!closed && !signal?.aborted && pending) {
        const point = pending;
        pending = null;
        try { await write(point); }
        catch (error) { if (!closed && !signal?.aborted) onError(error); }
      }
    } finally {
      running = false;
      signal?.removeEventListener('abort', close);
    }
  };
  return {
    enqueue(point) {
      if (closed || signal?.aborted) return;
      pending = point;
      if (!running) {
        running = true;
        signal?.addEventListener('abort', close, { once: true });
        void drain();
      }
    },
    close,
  };
}
