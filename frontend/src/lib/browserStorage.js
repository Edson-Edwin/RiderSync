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
