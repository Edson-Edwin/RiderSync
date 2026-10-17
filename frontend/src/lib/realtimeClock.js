// Phone/desktop wall clocks are not a reliable clock for shared live state.
// Anchor to the server, then use a monotonic clock so local clock changes cannot
// turn a current GPS fix into a stale/future update or reorder a stop event.
export function createRealtimeClock(fetchClock, { now = () => Date.now(), monotonic = () => performance.now() } = {}) {
  let anchor = null;
  let pending = null;

  const timestampNow = () => anchor
    ? anchor.serverTime + monotonic() - anchor.monotonicAt
    : now();

  const synchronize = async (signal) => {
    const elapsed = anchor ? monotonic() - anchor.monotonicAt : Infinity;
    if (anchor && elapsed >= 0 && elapsed < 60000 && Math.abs(now() - anchor.localAt - elapsed) < 2000) return;
    if (!pending || pending.signal?.aborted) {
      const request = { signal };
      pending = request;
      request.promise = (async () => {
        const started = monotonic();
        const response = await fetchClock({ signal, timeout: 5000 });
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const received = monotonic();
        const serverTime = Date.parse(response?.server_time);
        if (!Number.isFinite(serverTime)) throw new Error('Unable to synchronize live location time. Retrying automatically');
        if (pending === request) anchor = { serverTime: serverTime + (received - started) / 2, monotonicAt: received, localAt: now() };
      })().finally(() => { if (pending === request) pending = null; });
    }
    await pending.promise;
  };

  return {
    async timestampFor(timestamp, { signal } = {}) {
      const capturedAt = monotonic();
      const clientTime = timestamp == null ? now() : Date.parse(timestamp);
      if (!Number.isFinite(clientTime)) throw new Error('Invalid GPS timestamp');
      const ageAtCapture = now() - clientTime;
      try { await synchronize(signal); }
      catch (error) {
        // Older servers remain usable during a rolling deployment. Once the
        // new endpoint is live, the next GPS heartbeat synchronizes its clock.
        if (![404, 405].includes(error.status)) throw error;
        return new Date(clientTime).toISOString();
      }
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return new Date(timestampNow() - (monotonic() - capturedAt) - ageAtCapture).toISOString();
    },
    // Synchronous: logout must capture its current credentials immediately,
    // before another login can take place. Retries keep this exact timestamp.
    now: () => new Date(timestampNow()).toISOString(),
  };
}
