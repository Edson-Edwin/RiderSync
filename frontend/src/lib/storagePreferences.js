export const CONSENT_KEY = 'ridersync_storage_consent';
export const CONSENT_VERSION = '1';
export const RENTAL_VIEW_KEY = 'ridersync_rental_view';

export function readConsent() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONSENT_KEY));
    if (saved?.version !== CONSENT_VERSION || saved.value?.necessary !== true ||
        typeof saved.value.preferences !== 'boolean') return null;
    return { necessary: true, preferences: saved.value.preferences };
  } catch { return null; }
}

export function readRentalView(consent) {
  if (!consent?.preferences) return 'grid';
  try { return localStorage.getItem(RENTAL_VIEW_KEY) === 'list' ? 'list' : 'grid'; }
  catch { return 'grid'; }
}

export function writeRentalView(view, consent) {
  try {
    if (consent?.preferences) localStorage.setItem(RENTAL_VIEW_KEY, view === 'list' ? 'list' : 'grid');
    else localStorage.removeItem(RENTAL_VIEW_KEY);
  } catch { /* Blocked storage must not prevent using the marketplace. */ }
}

export function saveConsent(value, view) {
  const next = value ? { necessary: true, preferences: value.preferences === true } : null;
  try {
    if (next) localStorage.setItem(CONSENT_KEY, JSON.stringify({ value: next, version: CONSENT_VERSION, updatedAt: new Date().toISOString() }));
    else localStorage.removeItem(CONSENT_KEY);
  } catch { /* The choice still applies in memory for this page. */ }
  writeRentalView(view, next);
  return next;
}
