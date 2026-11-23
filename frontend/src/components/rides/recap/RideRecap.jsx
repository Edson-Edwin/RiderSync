import { useEffect, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { recapApi, validToken } from './recapApi';
import { encodeRecapPhoto } from './recapPhoto';
import RecapPreview, { checkPreview } from './RecapPreview';

export default function RideRecap({ ride, userId, onReuse }) {
  const [open, setOpen] = useState(false);
  return <section className="ride-details-section" aria-label="Ride recap">
    <h3>Ride recap</h3>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close ride recap' : 'Open ride recap'}</button>
    {open && <PrivateRecap key={userId + ':' + ride.id} ride={ride} userId={userId} onReuse={onReuse} />}
  </section>;
}

function PrivateRecap({ ride, userId, onReuse }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  const load = useRef(null);
  async function run(change) {
    if (request.current) return;
    const current = new AbortController();
    request.current = current;
    setBusy(true); setError('');
    try {
      if (navigator.onLine === false) throw new Error('You are offline. Reconnect to check arrivals and sharing.');
      if (change) await change(current.signal);
      if (current.signal.aborted) return;
      const fresh = await recapApi.get(ride.id, current.signal);
      if (current.signal.aborted) return;
      if (fresh.preview) checkPreview(fresh.preview);
      if (!Array.isArray(fresh.arrivals) || !Array.isArray(fresh.my_photos)) throw new Error('The recap could not be verified.');
      setData(fresh);
    } catch (problem) {
      if (!current.signal.aborted) { setData(null); setError(problem.message || 'Could not verify the recap.'); }
    } finally { if (request.current === current) { request.current = null; setBusy(false); } }
  }
  load.current = () => run();
  useEffect(() => {
    function clear() {
      const previous = request.current;
      request.current = null; previous?.abort(); setData(null); setBusy(false);
    }
    function check() {
      clear();
      if (!document.hidden) load.current();
    }
    check();
    window.addEventListener('pagehide', clear); window.addEventListener('pageshow', check);
    window.addEventListener('offline', check); window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      const previous = request.current;
      request.current = null; previous?.abort();
      window.removeEventListener('pagehide', clear); window.removeEventListener('pageshow', check);
      window.removeEventListener('offline', check); window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  const write = (action, fields) => run(signal => recapApi.put(ride.id, action, fields, signal));
  const rider = id => {
    if (id === userId) return 'You';
    const member = ride.participants?.find(person => (person.user_id || person.userId) === id);
    return member?.full_name || member?.fullName || (id === (ride.creator_id || ride.creatorId) ? 'Ride organizer' : 'Rider');
  };
  const arrived = data?.arrivals.find(person => person.user_id === userId);
  return <div aria-busy={busy}>
    {error && <p role="alert">{error}</p>}
    {!data && busy && <p role="status">Checking the private recap…</p>}
    <button type="button" disabled={busy} onClick={() => run()}>Refresh recap</button>
    {data && <>
      <h4>Safe arrival</h4>
      <p>Each rider reports their own arrival. An offline rider or someone who left early stays unconfirmed until they report.</p>
      <ul>{data.arrivals.map(person => <li key={person.user_id}>{rider(person.user_id)} · {person.reported ? 'Self-reported safe arrival' : 'Arrival unconfirmed'}</li>)}</ul>
      {arrived && <button type="button" disabled={busy} onClick={() => write('arrival', { reported: !arrived.reported })}>
        {arrived.reported ? 'Withdraw my arrival report' : 'Report my safe arrival'}</button>}
      <h4>Trip distance</h4>
      <p>{ride.routing?.route_kind === 'road' && Number.isFinite(ride.total_distance_km) ? 'Planned road distance · ' + ride.total_distance_km.toLocaleString() + ' km' : 'Planned road distance unavailable'}</p>
      <p>Recorded distance unavailable. RiderSync keeps the latest GPS position. It cannot reconstruct gaps or a rider’s full trip from that fix.</p>
      <h4>Shared recap</h4>
      <p>Everyone on this ride must approve the same preview before the organizer can share a link. Anyone with that link can view it. Edits retire the link and require fresh approvals.</p>
      {!data.preview && <p>The organizer has not prepared a preview.</p>}
      {data.owner && <Preparation key={'prepare:' + (data.revision || 'new')} data={data} busy={busy} write={write} />}
      {data.preview && <Sharing key={'share:' + data.revision} data={data} busy={busy} write={write}
        add={(id, file) => run(async signal => {
          const image = await encodeRecapPhoto(file);
          if (!signal.aborted) await recapApi.put(ride.id, 'photos/' + id, { revision: data.revision, image }, signal);
        })}
        remove={id => run(signal => recapApi.removePhoto(ride.id, id, data.revision, signal))}
        onImageError={() => { setData(null); setError('A photo could not be displayed. Refresh and review the complete preview.'); }} />}
      {data.owner && onReuse && <button type="button" disabled={busy} onClick={async event => {
        const trigger = event.currentTarget;
        await run(async signal => {
          const template = await recapApi.template(ride.id, signal);
          if (!signal.aborted) await onReuse(template, trigger, signal);
        });
      }}>Plan the next ride from this route</button>}
    </>}
  </div>;
}

function Preparation({ data, busy, write }) {
  const included = data.preview?.planned_stops != null;
  const [route, setRoute] = useState(included);
  return <fieldset disabled={busy}><legend>Route summary</legend>
    <label><input type="checkbox" checked={route} onChange={e => setRoute(e.target.checked)} />Include planned distance when available and the number of stops</label>
    <p>Stop names, home addresses, coordinates and rider locations are private.</p>
    <button type="button" disabled={Boolean(data.preview) && route === included}
      onClick={() => write('prepare', { include_route: route, revision: data.revision })}>{data.preview ? 'Update route summary' : 'Prepare recap preview'}</button>
  </fieldset>;
}

function Sharing({ data, busy, write, add, remove, onImageError }) {
  const { preview, revision } = data;
  const [seen, setSeen] = useState([]);
  const [file, setFile] = useState(null);
  const up = useRef(null);
  const [copied, setCopied] = useState('');
  const hasContent = preview.planned_stops !== null || preview.photos.length > 0;
  const complete = hasContent && preview.photos.every(photo => seen.includes(photo.id));
  const url = data.owner && validToken(data.link_token) ? new URL('/recap#' + data.link_token, window.location.origin).href : '';
  return <>
    <h4>Exact public preview</h4>
    <RecapPreview preview={preview} onImageError={onImageError}
      onImageLoad={id => setSeen(previous => previous.includes(id) ? previous : [...previous, id])} />
    <fieldset disabled={busy}><legend>Recap photos</legend>
      <p>Choose photos you have permission to share. Check faces, house numbers and plates in the image. Uploaded files have location metadata removed.</p>
      {preview.photos.map((photo, index) => (data.owner || data.my_photos.includes(photo.id)) &&
        <button key={photo.id} type="button" onClick={() => remove(photo.id)}>Remove photo {index + 1}</button>)}
      {preview.photos.length < 4 && <><label>Add a JPEG or PNG <input ref={up} type="file" accept="image/jpeg,image/png" onChange={event => setFile(event.target.files?.[0] || null)} /></label>
        <button type="button" disabled={!file} onClick={() => { const selected = file; setFile(null); up.current.value = ''; add(uuid(), selected); }}>Add selected photo to preview</button></>}
    </fieldset>
    <p>{data.approvals} of {data.required} participants approved this version.</p>
    <button type="button" disabled={busy || (!data.approved && !complete)}
      onClick={() => write('approval', { enabled: !data.approved, revision })}>{data.approved ? 'Withdraw my approval' : 'Approve this exact preview for sharing'}</button>
    {data.owner && (url ? <><p>Public recap link</p><input aria-label="Public recap link" readOnly value={url} />
      <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(url); setCopied('Link copied.'); } catch { setCopied('Select and copy the link shown.'); } }}>Copy recap link</button>
      {copied && <p role="status">{copied}</p>}
      <button type="button" disabled={busy} onClick={() => write('publication', { enabled: false, revision })}>Revoke recap link</button></> :
      <button type="button" disabled={busy || !data.approved || data.required < 1 || data.approvals !== data.required || !complete}
        onClick={() => write('publication', { enabled: true, revision })}>Create public recap link</button>)}
  </>;
}
