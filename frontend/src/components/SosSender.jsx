import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { v4 as uuid } from 'uuid';
import { EmergencyContactAPI } from '../api';
import { sosApi } from '../sosApi';
import { readBrowserStorage, writeBrowserStorage } from '../lib/browserStorage';
import { acknowledgmentUrl, describeLocation, readSosLocation, sosMessage } from '../lib/sosMessage';
import { normalizePhoneNumber } from '../lib/phoneNumber';
import './Sos.css';

const recipientStatus = {
  REQUESTED: 'Request prepared · sending and delivery unconfirmed',
  COMPOSER_OPENED: 'SMS draft requested · delivery unconfirmed',
  COMPOSER_FAILED: 'SMS draft failed to open · delivery unconfirmed',
  ACKNOWLEDGED: 'Acknowledged via contact link',
};

const composerOutcome = {
  SUBMITTED: 'Messages accepted the SMS for sending · delivery unconfirmed',
  CANCELLED: 'SMS cancelled in Messages · no message sent',
  FAILED: 'Messages reported that sending failed',
};

const retryWindow = 24 * 60 * 60 * 1000;

function isRecent(request, now) {
  return Number.isFinite(request?.createdAt) && now >= request.createdAt && now - request.createdAt < retryWindow;
}

function pendingRequest(key) {
  try {
    const request = JSON.parse(readBrowserStorage('sessionStorage', key));
    return isRecent(request, Date.now()) && typeof request?.id === 'string' && Array.isArray(request.contacts) && request.contacts.length &&
      request.contacts.every(id => typeof id === 'string') ? request : null;
  } catch { return null; }
}

function LocationChoice({ location, setLocation, now }) {
  const [status, setStatus] = useState('');
  const [waiting, setWaiting] = useState(false);
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current++; }, []);
  const description = describeLocation(location, now);
  function clear() {
    sequence.current++;
    setLocation(null);
    setStatus('');
    setWaiting(false);
  }
  function locate() {
    const request = ++sequence.current;
    setLocation(null);
    if (!navigator.geolocation) { setStatus('Location is unavailable on this device. You can continue without it.'); return; }
    setWaiting(true);
    setStatus('Getting your location…');
    const fail = () => {
      if (request !== sequence.current) return;
      setWaiting(false);
      setStatus('Couldn’t get a recent location. You can retry or continue without it.');
    };
    try {
      navigator.geolocation.getCurrentPosition(position => {
        if (request !== sequence.current) return;
        const fix = readSosLocation(position);
        if (!fix) { fail(); return; }
        setLocation(fix);
        setStatus('');
        setWaiting(false);
      }, fail, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
    } catch { fail(); }
  }
  return <section aria-label="Optional location">
    <h2>Location in your message</h2>
    <p>Include one GPS reading in your message if you choose. RiderSync does not upload the location.</p>
    {location && <p>{description || 'GPS reading expired. Your message will omit it until you refresh.'}</p>}
    <div className="sos-actions"><button type="button" onClick={locate} disabled={waiting}>{location ? 'Refresh location' : 'Include my current location'}</button>
      {(waiting || location) && <button type="button" onClick={clear}>{waiting ? 'Cancel location lookup' : 'Remove location'}</button>}</div>
    {status && <p role="status">{status}</p>}
  </section>;
}

function Recipient({ recipient, active, location, now, record, busy }) {
  const [feedback, setFeedback] = useState('');
  const preview = useRef(null);
  const phone = normalizePhoneNumber(recipient.phone_number);
  const url = acknowledgmentUrl(recipient.ack_path, window.location.origin);
  const makeMessage = instant => sosMessage(url, describeLocation(location, instant));
  const message = makeMessage(now);
  const smsHref = text => `sms:${phone}?body=${encodeURIComponent(text)}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(makeMessage(Date.now()));
      setFeedback('Message copied.');
    } catch {
      preview.current?.focus();
      preview.current?.select();
      setFeedback('Copy the selected message manually.');
    }
  }
  return <article className="sos-recipient">
    <h3>{recipient.name}</h3>
    <p role="status" aria-label={`Help request for ${recipient.name}`} aria-atomic="true">{(recipient.status === 'COMPOSER_OPENED' && composerOutcome[recipient.composer_outcome]) || recipientStatus[recipient.status] || 'Delivery unconfirmed'}</p>
    {phone && <a href={`tel:${phone}`}>Call {recipient.name} · {phone}</a>}
    {active && recipient.status !== 'ACKNOWLEDGED' && <>
      <label>Message for {recipient.name}<textarea ref={preview} readOnly value={message} rows={4} /></label>
      {!url && <p>The acknowledgment link is unavailable. Call the contact to confirm receipt.</p>}
      <div className="sos-actions">
        {phone && !busy && <a href={smsHref(message)} onClick={event => {
          event.currentTarget.href = smsHref(makeMessage(Date.now()));
          record(recipient.id, 'COMPOSER_OPENED');
        }}>Open SMS for {recipient.name}</a>}
        <button type="button" onClick={copy}>Copy message for {recipient.name}</button>
        {phone && <button type="button" disabled={busy} onClick={() => record(recipient.id, 'COMPOSER_FAILED')}>SMS didn’t open for {recipient.name}</button>}
      </div>
      {feedback && <p role="status">{feedback}</p>}
    </>}
  </article>;
}

function DirectContact({ contacts, location, setLocation, now }) {
  const [entered, setEntered] = useState('');
  const [info, setInfo] = useState('');
  const phone = normalizePhoneNumber(entered);
  const preview = useRef(null);
  const message = sosMessage(null, describeLocation(location, now));
  return <section aria-label="Contact someone directly">
    <h2>Call or text directly</h2>
    <p>Mobile service may still work. A direct message has no RiderSync acknowledgment link.</p>
    {contacts.length > 0 && <label>Use a saved contact
      <select defaultValue="" onChange={event => setEntered(event.target.value)}><option value="">Choose a contact</option>
        {contacts.map(contact => <option key={contact.id} value={contact.phone_number}>{contact.name}</option>)}</select></label>}
    <label>Contact phone number<input type="tel" autoComplete="off" value={entered} onChange={event => setEntered(event.target.value)} /></label>
    {entered && !phone && <p>Enter a complete phone number, including the country code for numbers outside India.</p>}
    <LocationChoice location={location} setLocation={setLocation} now={now} />
    <label>Direct message<textarea ref={preview} readOnly rows={3} value={message} /></label>
    <div className="sos-actions">
      {phone && <><a href={`tel:${phone}`}>Call this contact</a>
        <a href={`sms:${phone}?body=${encodeURIComponent(message)}`} onClick={event => {
          event.currentTarget.href = `sms:${phone}?body=${encodeURIComponent(sosMessage(null, describeLocation(location, Date.now())))}`;
        }}>Open direct SMS</a></>}
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(sosMessage(null, describeLocation(location, Date.now()))); setInfo('Message copied.'); }
        catch { preview.current?.focus(); preview.current?.select(); setInfo('Copy the selected message manually.'); }
      }}>Copy direct message</button>
    </div>
    {info && <p role="status">{info}</p>}
  </section>;
}

export default function SosSender({ userId }) {
  const client = useQueryClient();
  const queryKey = ['manual-sos', userId];
  const recoveryKey = `sos-pending:${userId}`;
  const [pending, setPending] = useState(() => pendingRequest(recoveryKey));
  const [selected, setSelected] = useState(() => pending?.contacts || []);
  const [review, setReview] = useState(Boolean(pending));
  const [another, setAnother] = useState(false);
  const [location, setLocation] = useState(null);
  const [now, setNow] = useState(Date.now);
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const focusStep = useRef(false);
  const stepHeading = useCallback(node => {
    if (node && focusStep.current) {
      node.focus();
      focusStep.current = false;
    }
  }, []);
  function changeReview(next) {
    focusStep.current = true;
    setReview(next);
  }
  const latest = useQuery({
    queryKey, queryFn: ({ signal }) => sosApi.latest(signal), staleTime: 0, gcTime: 0, retry: false,
    refetchOnWindowFocus: true, refetchOnReconnect: true,
    refetchInterval: query => query.state.data?.status === 'OPEN' && !busy ? 5000 : false,
  });
  const contacts = useQuery({ queryKey: ['sos-contacts', userId], queryFn: () => EmergencyContactAPI.list(), gcTime: 0, retry: false });
  const incident = latest.data;
  const expires = Date.parse(incident?.expires_at);
  const effectiveStatus = incident?.status === 'OPEN' && Number.isFinite(expires) && expires <= now ? 'EXPIRED' : incident?.status;
  const open = effectiveStatus === 'OPEN';
  const drafting = latest.isSuccess && !open && (!incident || another || pending);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const network = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', network);
    window.addEventListener('offline', network);
    return () => { clearInterval(tick); window.removeEventListener('online', network); window.removeEventListener('offline', network); };
  }, []);
  useEffect(() => {
    if (open) {
      writeBrowserStorage('sessionStorage', recoveryKey, null);
      setPending(null);
      setReview(false);
      setAnother(false);
      setSelected([]);
    }
  }, [open, recoveryKey]);
  async function mutate(action, failure) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await client.cancelQueries({ queryKey, exact: true });
      const result = await action();
      await client.cancelQueries({ queryKey, exact: true });
      if (result?.id) client.setQueryData(queryKey, result);
      else await latest.refetch();
      return true;
    } catch (problem) {
      setError(failure);
      if (navigator.onLine !== false) await latest.refetch();
      if ([400, 404, 409, 422].includes(problem.status)) {
        writeBrowserStorage('sessionStorage', recoveryKey, null);
        setPending(null);
        setReview(false);
      }
      return false;
    } finally { lock.current = false; setBusy(false); }
  }
  function create() {
    if (lock.current || !selected.length || !online) return;
    if (pending && !isRecent(pending, Date.now())) {
      writeBrowserStorage('sessionStorage', recoveryKey, null);
      setPending(null);
      setReview(false);
      setError('The previous retry period ended. Review your selection before creating a new request.');
      return;
    }
    const request = pending || { id: uuid(), contacts: selected, createdAt: Date.now() };
    writeBrowserStorage('sessionStorage', recoveryKey, JSON.stringify(request));
    setPending(request);
    focusStep.current = true;
    mutate(() => sosApi.create(request.id, request.contacts), 'Couldn’t confirm creation. Check status or retry the same request.').then(success => {
      if (success) {
        writeBrowserStorage('sessionStorage', recoveryKey, null);
        setPending(null);
        setReview(false);
        setAnother(false);
      } else focusStep.current = false;
    });
  }
  function close(status) {
    mutate(() => sosApi.close(incident.id, status), 'Couldn’t confirm the request was closed. Check status and retry.').then(success => {
      if (success) setLocation(null);
    });
  }
  function record(id, status) {
    if (navigator.onLine === false) {
      setError('Your SMS attempt cannot be recorded offline. Confirm receipt with the contact directly.');
      return;
    }
    mutate(() => sosApi.attempt(incident.id, id, status), 'Couldn’t save the SMS attempt. Delivery is unconfirmed. Check with the contact directly.');
  }
  return <div className="sos-page">
    <h1>Request help</h1>
    <p><a className="sos-call" href="tel:112">Call 112 in India</a></p>
    <p>No one monitors this page. RiderSync does not call emergency services. For immediate help, call directly.</p>
    {!online && <p role="alert">You’re offline. Request and acknowledgment updates need internet. Calls and SMS depend on mobile service.</p>}
    {latest.isLoading && <p role="status">Checking your requests…</p>}
    {(latest.isError || incident) && <div className="sos-actions">
      {latest.isError && <p role="alert">Couldn’t refresh your request. Displayed details may be out of date.</p>}
      <button type="button" disabled={!online || latest.isFetching || busy} onClick={() => latest.refetch()}>Refresh request status</button></div>}
    {error && <p role="alert">{error}</p>}
    {!open && (!online || latest.isError || contacts.isError) && <DirectContact contacts={contacts.data || []} location={location} setLocation={setLocation} now={now} />}
    {incident && <section aria-label="Request status">
      <h2 ref={stepHeading} tabIndex={-1}>{{ OPEN: 'Open help request', EXPIRED: 'Request expired', CANCELLED: 'Request cancelled', RESOLVED: 'Request resolved' }[effectiveStatus] || 'Request status unavailable'}</h2>
      {open && Number.isFinite(expires) && <p>Contact links expire at <time dateTime={incident.expires_at}>{new Date(expires).toLocaleString()}</time>.</p>}
      {open && <><p>Review each message, open its SMS draft, then press Send in your messaging app. A draft does not confirm delivery. You can also call or copy the message. Anyone who receives a forwarded link can acknowledge it, so call the contact to verify who responded.</p>
        <LocationChoice location={location} now={now} setLocation={setLocation} /></>}
      {(incident.recipients || []).map(recipient => <Recipient key={recipient.id} recipient={recipient} active={open} location={location} now={now} record={record} busy={busy} />)}
      {open ? <div className="sos-actions">
        <button type="button" disabled={busy || !online} onClick={() => close('RESOLVED')}>Mark resolved</button>
        <button type="button" disabled={busy || !online} onClick={() => close('CANCELLED')}>Cancel help request</button>
      </div> : !drafting && <button type="button" onClick={() => { setAnother(true); setLocation(null); setError(''); }}>Prepare another request</button>}
    </section>}
    {drafting && online && <section aria-label="Prepare a request">
      {review ? <>
        <h2 key="review" ref={stepHeading} tabIndex={-1}>Confirm your help request</h2>
        <p>Prepare a private reply link for each selected contact. You choose when to send each message.</p>
        <ul>{selected.map(id => <li key={id}>{contacts.data?.find(c => c.id === id)?.name || 'Selected safety contact'}</li>)}</ul>
        <p>{describeLocation(location, now) || 'Your message will omit your location.'}</p>
        <div className="sos-actions"><button type="button" disabled={busy || !online} onClick={create}>{pending ? 'Retry same request' : 'Create help request'}</button>
          {!pending && <button type="button" disabled={busy} onClick={() => changeReview(false)}>Back to contacts</button>}</div>
      </> : <>
        <h2 key="contacts" ref={stepHeading} tabIndex={-1}>Choose safety contacts</h2>
        {contacts.isLoading && <p role="status">Loading safety contacts…</p>}
        {contacts.isError && <><p role="alert">Couldn’t load your safety contacts.</p><button type="button" onClick={() => contacts.refetch()}>Retry loading contacts</button></>}
        {contacts.isSuccess && !contacts.data?.length && <p>Add a trusted contact to prepare a message.</p>}
        <fieldset><legend>Who needs to hear from you?</legend>
          {(contacts.data || []).map(contact => <label key={contact.id}><input type="checkbox" checked={selected.includes(contact.id)} disabled={selected.length >= 50 && !selected.includes(contact.id)} onChange={event => {
            const checked = event.target.checked;
            setSelected(current => checked ? [...current, contact.id] : current.filter(id => id !== contact.id));
          }} /> {contact.name} · {contact.phone_number}</label>)}</fieldset>
        <a href="/contacts">Manage safety contacts</a>
        {!contacts.isError && <LocationChoice location={location} now={now} setLocation={setLocation} />}
        <button type="button" disabled={!selected.length || !online} onClick={() => { changeReview(true); setError(''); }}>Review help request</button>
      </>}
    </section>}
  </div>;
}
