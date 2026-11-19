import { readBrowserStorage, writeBrowserStorage } from './browserStorage';

export function rideMapDraftKey(userId, draftId) {
  return userId && draftId ? `ridersync:ride-draft:${userId}:${draftId}` : null;
}

export function readRideMapDraft(key) {
  if (!key) return null;
  try {
    const draft = JSON.parse(readBrowserStorage('sessionStorage', key));
    if (draft && typeof draft.title === 'string' && Array.isArray(draft.waypoints) &&
        draft.waypoints.every(point => point && typeof point === 'object')) return draft;
  } catch { /* A damaged draft cannot be published. */ }
  return null;
}

export function saveRideMapDraft(key, draft) {
  if (key) writeBrowserStorage('sessionStorage', key, draft ? JSON.stringify(draft) : null);
}
