// EventSource retries reuse the old token. Refresh through the same authorized
// snapshot that reconciles lost updates, then subscribe with current credentials.
const SILENCE_MS = 2200;
const OPEN_TIMEOUT_MS = 2200;

export function trackingReconnectDelay(failures, random = Math.random()) {
  const delay = failures === 0 ? 0 : Math.min(15000, 500 * 2 ** Math.min(failures - 1, 5));
  return delay + Math.floor(random * 300);
}

function decodeFix(row, rideId, strict, now) {
  let fix = row;
  if (Array.isArray(row)) {
    if (row.length !== 7) return null;
    const [user_id, timestamp, latitude, longitude, speed_kmh, heading, accuracy] = row;
    if (!Number.isFinite(speed_kmh) || speed_kmh < 0 || !Number.isFinite(heading)) return null;
    fix = { user_id, timestamp, latitude, longitude, speed_kmh, heading, accuracy };
  }
  if (!fix || typeof fix !== 'object') return null;
  if ((fix.ride_id != null && String(fix.ride_id) !== String(rideId)) ||
      (fix.rideId != null && String(fix.rideId) !== String(rideId))) return null;
  fix.ride_id ??= rideId;
  fix.speed_kmh ??= fix.speedKmh ?? fix.speed ?? 0;
  fix.heading ??= 0;
  const time = Date.parse(fix.timestamp);
  if (strict) {
    const id = fix.user_id ?? fix.userId;
    if (typeof id !== 'string' || !id.trim() || id.length > 128 || Object.hasOwn(Object.prototype, id) ||
        typeof fix.timestamp !== 'string' || fix.timestamp[10] !== 'T' || !Number.isFinite(time) ||
        !Number.isFinite(fix.speed_kmh) || (fix.speed_kmh < 0 && fix.speed_kmh !== -1) ||
        !Number.isFinite(fix.heading) ||
        (fix.accuracy != null && (!Number.isFinite(fix.accuracy) || fix.accuracy < 0 || fix.accuracy > 100000)) ||
        (fix.age_seconds != null && (!Number.isFinite(fix.age_seconds) || fix.age_seconds < 0)) ||
        (fix.offline != null && typeof fix.offline !== 'boolean')) return null;
    if (fix.speed_kmh !== -1 && (!Number.isFinite(fix.latitude) || Math.abs(fix.latitude) > 90 ||
        !Number.isFinite(fix.longitude) || Math.abs(fix.longitude) > 180)) return null;
  }
  if (fix.age_seconds == null && fix.timestamp) {
    const elapsed = (now - time) / 1000;
    // Unsynchronized device clocks must not make a just-received fix stale.
    if (elapsed >= 0 && elapsed <= 30) fix.age_seconds = elapsed;
  }
  return fix;
}

// Single legacy objects, one v2 tuple, or a batch of records. Decode the
// entire data line before exposing a prefix to presence or marker code.
export function decodeTrackingBatch(event, rideId) {
  const value = JSON.parse(event.data);
  const strict = Array.isArray(value);
  const rows = strict && typeof value[0] !== 'string' ? value : [value];
  const now = Date.now();
  for (let i = 0; i < rows.length; i++) {
    const fix = decodeFix(rows[i], rideId, strict, now);
    if (!fix) return [];
    rows[i] = fix;
  }
  return rows;
}

export function createTrackingStream(open, snapshot) {
  let source, timer, attempt;
  let closed = false;
  let failures = 0;
  let lastActivity = 0;
  const disconnect = () => {
    clearTimeout(timer);
    const old = source;
    source = null;
    old?.close();
    attempt?.abort();
    attempt = null;
  };

  const stream = {
    onopen: null, onmessage: null, onerror: null, onsnapshot: null, onsuspend: null,
    get url() { return source?.url; },
    get recovering() { return Boolean(attempt); },
    close() {
      closed = true;
      disconnect();
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('online', resume);
    },
  };

  function failed(error) {
    disconnect();
    stream.onerror?.(error);
    if (closed) return;
    if ([401, 403, 404].includes(error.status)) {
      stream.close();
      return;
    }
    const delay = trackingReconnectDelay(failures);
    failures++;
    timer = setTimeout(reconnect, delay);
  }

  async function reconnect() {
    if (closed || attempt || document.hidden) return;
    disconnect();
    const current = attempt = new AbortController();
    try {
      const locations = await snapshot({ signal: current.signal, timeout: 2000 });
      if (attempt !== current || document.hidden) return;
      if (Array.isArray(locations)) stream.onsnapshot?.(locations);
      connect();
    } catch (error) {
      if (attempt === current) failed(error);
    } finally {
      if (attempt === current) attempt = null;
    }
  }

  function resume() {
    if (closed || document.hidden || attempt) return;
    failures = 0;
    disconnect();
    stream.onerror?.({ type: 'resuming' });
    void reconnect();
  }

  // This is the map/presence reader. Only LiveTrackingContext owns publication.
  function visibilityChanged() {
    if (!document.hidden) return resume();
    disconnect();
    stream.onsuspend?.();
  }

  function connect() {
    if (closed || document.hidden) return;
    const current = source = open();
    // A proxy can accept TCP and never finish opening the HTTP stream.
    timer = setTimeout(() => failed({ type: 'open-timeout' }), OPEN_TIMEOUT_MS);
    current.onerror = event => { if (source === current) failed(event); };
    current.onopen = event => {
      if (source !== current) return;
      clearTimeout(timer);
      stream.onopen?.(event);
    };
    current.onmessage = event => {
      if (source !== current) return;
      failures = 0;
      lastActivity = performance.now();
      stream.onmessage?.(event);
    };
    // Legacy servers never send a named pulse. A quiet legacy ride is valid.
    let watching = false;
    const checkSilence = () => {
      if (source !== current || document.hidden) return;
      const remaining = SILENCE_MS - (performance.now() - lastActivity);
      if (remaining > 0) timer = setTimeout(checkSilence, remaining);
      else failed({ type: 'silence' });
    };
    current.addEventListener?.('pulse', () => {
      if (source !== current) return;
      failures = 0;
      lastActivity = performance.now();
      if (!watching) {
        watching = true;
        timer = setTimeout(checkSilence, SILENCE_MS);
      }
    });
  }

  connect();
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('online', resume);
  return stream;
}
