// Essential session state must still work when storage is blocked or full.
// Failed writes live only in this tab until reload, including deletion tombstones.
const fallback = new Map();

export function readBrowserStorage(store, key) {
  const id = `${store}:${key}`;
  if (fallback.has(id)) return fallback.get(id);
  try { return window[store].getItem(key); }
  catch { return null; }
}

export function writeBrowserStorage(store, key, value) {
  const id = `${store}:${key}`;
  try {
    if (value == null) window[store].removeItem(key);
    else window[store].setItem(key, value);
    fallback.delete(id);
  } catch { fallback.set(id, value ?? null); }
}

// These entries can contain an itinerary, contact selection, or pending private write.
const privatePrefixes = [
  'ridersync.offline-pack.v1.', 'ridersync:ride-publication:', 'ridersync:unsaved-draft:',
  'ridersync:ride-draft:', 'sos-pending:', 'ridersync:rental-booking:', 'ridersync-event-admission:',
];

export function clearPrivateBrowserData() {
  for (const store of ['localStorage', 'sessionStorage']) {
    const keys = new Set();
    for (const id of fallback.keys()) {
      if (id.startsWith(store + ':')) keys.add(id.slice(store.length + 1));
    }
    try {
      const storage = window[store];
      for (let i = 0; i < storage.length; i++) keys.add(storage.key(i));
    } catch { /* The tab can still clear its in-memory fallback. */ }
    for (const key of keys) {
      if (key && privatePrefixes.some(prefix => key.startsWith(prefix))) {
        writeBrowserStorage(store, key, null);
      }
    }
  }
}
