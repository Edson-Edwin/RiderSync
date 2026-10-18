import { useStoragePreferences } from '../context/StoragePreferences';

export default function StoragePolicy() {
  const { openPreferences } = useStoragePreferences();
  return <article className="storage-policy">
    <h1>Cookies & browser storage</h1>
    <p>You can use RiderSync with optional storage turned off. This page describes the storage used by this app.</p>
    <h2>Essential storage</h2>
    <p>Sign-in and refresh credentials are kept in this browser’s local storage until you sign out or clear browser data. A pending ride invitation uses session storage. Your storage choice is saved locally so we can respect it on your next visit. If storage is blocked, essential session state works in this tab and is lost on reload.</p>
    <h2>Optional display preferences</h2>
    <p>If you allow preferences, we remember your rental grid or list layout in local storage on this browser. Rejecting preferences removes that saved layout and restores the grid. You can change your choice below.</p>
    <h2>Fast pages and current information</h2>
    <p>Versioned app assets use the browser cache. API results use short-lived memory caches that are cleared when accounts change or you sign out. We do not persist your profile, bookings, messages, or live rider positions in those caches across page reloads. Live location sharing and chat use their live connections and recovery requests.</p>
    <h2>Cookies and external services</h2>
    <p>This consent feature adds no HTTP cookies. Small local storage records stay on your browser instead of accompanying every request. We do not load advertising or analytics trackers. Maps and place searches contact external map and geocoding providers; location access and ride sharing remain separate controls.</p>
    <button type="button" onClick={openPreferences}>Cookie settings</button>
  </article>;
}
