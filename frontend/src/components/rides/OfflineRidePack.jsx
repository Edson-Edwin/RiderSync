import React, { useEffect, useState } from 'react';
import { EmergencyContactAPI, RidesAPI } from '../../api';
import { readBrowserStorage, writeBrowserStorage } from '../../lib/browserStorage';
import { offlineItinerary, offlinePackFile, packContacts, packDigest } from '../../lib/offlineRidePack';

const membershipLeaseMs = 30_000;

function readReceipt(key) {
  try {
    const data = JSON.parse(readBrowserStorage('localStorage', key));
    if (/^[0-9a-f]{64}$/.test(data?.digest) && Number.isFinite(Date.parse(data.preparedAt)) && Array.isArray(data.selectedIds)) return data;
  } catch { /* A new download can replace an unreadable receipt. */ }
  return null;
}

export default function OfflineRidePack({ ride, userId }) {
  const key = 'ridersync.offline-pack.v1.' + encodeURIComponent(userId) + '.' + encodeURIComponent(ride.id);
  const [receipt, setReceipt] = useState(() => readReceipt(key));
  const [selected, setSelected] = useState(() => receipt?.selectedIds || []);
  const [opened, setOpened] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [refresh, setRefresh] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null);
  const checking = opened || Boolean(receipt);
  useEffect(() => {
    const handle = () => setOnline(navigator.onLine);
    window.addEventListener('online', handle); window.addEventListener('offline', handle);
    return () => { window.removeEventListener('online', handle); window.removeEventListener('offline', handle); };
  }, []);
  useEffect(() => {
    let current = true;
    setSnapshot(null); setError('');
    if (!checking || !online) return;
    const expiresAt = Date.now() + membershipLeaseMs;
    const refreshAccess = () => {
      current = false;
      setSnapshot(null);
      if (document.visibilityState !== 'hidden') setRefresh(i => i + 1);
    };
    const timer = setTimeout(refreshAccess, membershipLeaseMs);
    window.addEventListener('focus', refreshAccess);
    document.addEventListener('visibilitychange', refreshAccess);
    if (document.visibilityState !== 'hidden') {
      Promise.all([
        RidesAPI.get(ride.id), RidesAPI.membership(ride.id),
        EmergencyContactAPI.list().then(packContacts).catch(() => null),
      ]).then(([latest, membership, contacts]) => {
        if (!current || Date.now() >= expiresAt) return;
        if (String(latest?.id) !== String(ride.id) || membership?.member !== true
            || (membership.status && membership.status !== 'ACCEPTED') || String(membership.user_id) !== String(userId)) {
          throw new Error('An accepted place on this ride is required to prepare the pack.');
        }
        const itinerary = offlineItinerary(latest);
        setSnapshot({ itinerary, contacts, expiresAt, preparedAt: new Date().toISOString() });
      }).catch(failure => { if (current) setError(failure.message || 'Could not check this ride. Reconnect and try again.'); });
    }
    return () => {
      current = false;
      clearTimeout(timer);
      window.removeEventListener('focus', refreshAccess);
      document.removeEventListener('visibilitychange', refreshAccess);
    };
  }, [checking, online, refresh, ride.id, ride.updated_at, ride.updatedAt, userId]);
  useEffect(() => {
    let current = true, url;
    setFile(null);
    if (snapshot && (snapshot.contacts || !selected.length)) {
      const contacts = (snapshot.contacts || []).filter(c => c.phone && selected.includes(c.id)).sort((a, b) => a.id.localeCompare(b.id));
      packDigest(snapshot.itinerary, contacts).then(digest => {
        if (!current) return;
        const blob = offlinePackFile(snapshot.itinerary, contacts, digest, snapshot.preparedAt);
        url = URL.createObjectURL(blob);
        setFile({ snapshot, selected, digest, url, size: blob.size, selectedIds: contacts.map(c => c.id) });
      }).catch(() => { if (current) setError('This browser could not prepare the file. Try again in a browser with secure downloads.'); });
    }
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
  }, [snapshot, selected]);
  const ready = online && file && file.snapshot === snapshot && file.selected === selected;
  const omitted = snapshot?.contacts ? selected.filter(id => !snapshot.contacts.some(contact => contact.id === id && contact.phone)).length : 0;
  const toggle = id => setSelected(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]);
  const download = event => {
    if (!ready || !navigator.onLine || Date.now() >= snapshot.expiresAt) {
      event.preventDefault();
      setRefresh(i => i + 1);
      return;
    }
    const next = { digest: file.digest, preparedAt: snapshot.preparedAt, selectedIds: file.selectedIds };
    writeBrowserStorage('localStorage', key, JSON.stringify(next)); setReceipt(next);
  };
  const forget = () => {
    writeBrowserStorage('localStorage', key, null); setReceipt(null); setSelected([]); setOpened(false);
  };
  return <section className="ride-details-section" aria-label="Offline ride pack">
    <h3>Offline ride pack</h3>
    <p>Download the stop order, coordinates, briefing and contacts you select. Open the HTML file from Downloads when you lose signal. The file stays on this device after logout. Delete it from Downloads on a shared device.</p>
    {receipt && <div>
      <p>Last download requested {new Date(receipt.preparedAt).toLocaleString()} · version {receipt.digest.slice(0, 12)}.</p>
      {ready && <p role="status">{receipt.digest === file.digest ? 'Your last export matches the latest check.' : 'The route, briefing or selected contacts differ from your last download. Download a new copy.'}</p>}
      <button type="button" onClick={forget}>Forget download record</button>
      <small>Delete saved copies from Downloads to remove them from this device.</small>
    </div>}
    {!online && <p role="status">Offline. Open your previously downloaded file to see the saved plan.</p>}
    {!opened && <button type="button" disabled={!online} onClick={() => setOpened(true)}>Prepare offline pack</button>}
    {checking && online && !snapshot && !error && <p role="status">Checking the ride and contacts…</p>}
    {error && <p role="alert">{error}</p>}
    {checking && online && <button type="button" onClick={() => setRefresh(i => i + 1)}>Check latest plan</button>}
    {opened && snapshot && online && <>
      <p>Coverage · {snapshot.itinerary.stops.length} stops from {snapshot.itinerary.stops[0].name} to {snapshot.itinerary.stops.at(-1).name}. Includes a waypoint diagram. Street maps, turn guidance and live rider locations are unavailable offline.</p>
      <p>{Object.keys(snapshot.itinerary.briefing).length ? 'Organizer briefing included.' : 'No organizer briefing is available.'}</p>
      <fieldset><legend>Include contacts in the saved file</legend>
        {snapshot.contacts === null && <p>Your contacts could not be checked. Retry or download with no contacts.</p>}
        {omitted > 0 && <p>{omitted} previously selected contact(s) are unavailable and will be omitted from this download.</p>}
        {snapshot.contacts?.length === 0 && <p>No contacts saved on your account.</p>}
        {snapshot.contacts?.map(c => <label key={c.id} className="offline-pack-contact"><input type="checkbox" disabled={!c.phone} checked={Boolean(c.phone && selected.includes(c.id))} onChange={() => toggle(c.id)} />
          <span>{c.name} · {c.phone || 'Valid phone number required'}</span></label>)}
        {snapshot.contacts === null && selected.length > 0 && <button type="button" onClick={() => setSelected([])}>Exclude all contacts</button>}
      </fieldset>
      {ready && <>
        <p>Download size · {file.size.toLocaleString()} bytes. Version {file.digest.slice(0, 12)}. Checked {new Date(snapshot.preparedAt).toLocaleString()}.</p>
        <a href={file.url} download={'RiderSync-' + String(ride.id).replace(/[^a-zA-Z0-9-]/g, '') + '-' + file.digest.slice(0, 12) + '.html'} onClick={download}>Download offline ride pack</a>
      </>}
    </>}
  </section>;
}
