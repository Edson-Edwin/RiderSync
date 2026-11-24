import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { v4 as uuid } from 'uuid';
import { clubApi } from '../../clubApi';
import { RidesAPI } from '../../api';
import { normalizeDraft } from '../../lib/accountRideDraft';
import { formatLocalDate } from '../../lib/localDate';
import DecisionDialog from '../core/DecisionDialog';
import { useAccountRideDraft } from '../rides/AccountRideDraft';

const indianOffset = 330 * 60 * 1000;
export const formatTime = iso => new Date(iso).toLocaleString(undefined, { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
function indiaInput(iso) {
  const instant = new Date(iso).getTime();
  return Number.isFinite(instant) ? new Date(instant + indianOffset).toISOString().slice(0,16) : '';
}
export function indiaInstant(input) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return null;
  const iso = input + ':00+05:30';
  return indiaInput(iso) === input && Date.parse(iso) > Date.now() ? iso : null;
}

function chosenDraft(raw) {
  if (!raw?.scheduled_at || !Number.isFinite(Date.parse(raw.scheduled_at))) throw Error('This occurrence has no valid departure.');
  const date = new Date(raw.scheduled_at);
  return normalizeDraft({ ...raw, privacy: 'PRIVATE', departure_mode: 'SCHEDULED', departure_date: formatLocalDate(date),
    departure_time: date.toTimeString().slice(0,5), image_url: '', cover_upload_pending: false, send_invites: false, step: 1 });
}

function CreateSeries({ clubId, userId, onCreated }) {
  const [page,setPage] = useState(0), [search,setSearch] = useState(''), [q,setQ] = useState('');
  const [source,setSource] = useState(''), [start,setStart] = useState(''), [weeks,setWeeks] = useState('4');
  const [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const attempt = useRef(null), lock = useRef(false);
  const rides = useQuery({queryKey: ['club-source-rides',userId,q,page],
    queryFn: ({signal}) => RidesAPI.listPage({mineOnly:true,view:'all',limit:24,page,search:q},{signal}), retry:false, gcTime:0});
  const owned = rides.data?.data?.filter(ride => (ride.creator_id || ride.creatorId) === userId) || [];
  async function create(e) {
    e.preventDefault();
    if (lock.current) return;
    const first = indiaInstant(start);
    if (!first || !owned.some(r => r.id === source) || !Number.isInteger(Number(weeks)) || +weeks < 1 || +weeks > 12) {
      setError('Choose one of your rides, a future departure in India and 1–12 weeks.'); return;
    }
    const signature = JSON.stringify([source,first,weeks]);
    if (attempt.current?.signature !== signature) attempt.current = {signature,id:uuid()};
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await clubApi.createSeries(clubId,{request_id:attempt.current.id,source_ride_id:source,first_departure:first,weeks:Number(weeks)});
      if (!result?.id) throw Error('Could not confirm creation. Retry your original selection.');
      onCreated();
    } catch (err) { setError(err.message || 'Could not create the weekly plan.'); }
    finally { lock.current = false; setBusy(false); }
  }
  function changePage(n) { setPage(n); setSource(''); }
  return <div className="club-series-form"><h3>New weekly plan</h3>
    <form className="club-actions" onSubmit={e => { e.preventDefault(); setQ(search.trim()); changePage(0); }}>
      <label>Search your rides<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label><button>Find rides</button>
    </form>
    {rides.isError ? <p role="alert">Couldn’t load your rides. <button onClick={() => rides.refetch()}>Retry rides</button></p> :
      <form onSubmit={create}>
        <label>Ride you own<select required value={source} onChange={e => setSource(e.target.value)}>
          <option value="">Choose a ride</option>{owned.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
        {rides.isPending && <p role="status">Loading your rides…</p>}
        {rides.isSuccess && !owned.length && <p>No rides you own on this page.</p>}
        {(page > 0 || rides.data?.pageCount > 1) && <div className="club-actions">
          <button type="button" disabled={!page} onClick={() => changePage(page-1)}>Previous rides</button>
          <span>Page {page+1}</span><button type="button" disabled={page+1 >= (rides.data?.pageCount || 0)} onClick={() => changePage(page+1)}>Next rides</button></div>}
        <div className="club-fields"><label>First departure (India time)<input type="datetime-local" required value={start} onChange={e => setStart(e.target.value)} /></label>
          <label>Weeks<input type="number" min="1" max="12" step="1" required value={weeks} onChange={e => setWeeks(e.target.value)} /></label></div>
        <p>Club organizers can reuse this ride’s named stops and coordinates. Each occurrence starts without riders or invitations.</p>
        <button disabled={busy || !source}>Create weekly plan</button>
      </form>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function OccurrenceActions({ clubId, series, item, refresh }) {
  const editor = useAccountRideDraft(), navigate = useNavigate(), focus = useRef(null);
  const [review,setReview] = useState(null), [time,setTime] = useState(''), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const lock = useRef(false), alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const outdated = Boolean(review && review.revision !== item.revision);
  async function perform(fn) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await fn(); }
    catch (e) {
      if (alive.current) { setError(e.message || 'Could not confirm the change.'); if ([403,404,409].includes(e.status)) refresh(); }
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  function open(e,action) {
    focus.current = e.currentTarget;
    setError(''); setTime(indiaInput(item.scheduled_at));
    const captured = {action,revision:item.revision,status:item.status,scheduled:item.scheduled_at};
    if (action !== 'copy') { setReview(captured); return; }
    void perform(async () => {
      if (!editor) throw Error('Open the planner after signing in to access your account draft.');
      const preview = await clubApi.occurrenceDraft(clubId,series.id,item.id,captured.revision);
      if (!alive.current) return;
      await editor.load();
      if (!alive.current) return;
      const current = editor.snapshot();
      if (!['saved','empty'].includes(current.status)) throw Error('Open the planner to resolve your pending draft before copying this occurrence.');
      setReview({...captured,preview:chosenDraft(preview.draft),expected:current.revision,existing:!!current.draft,previous:current.draft?.title || 'Untitled ride'});
    });
  }
  async function confirm() {
    if (!review || outdated) return;
    await perform(async () => {
      if (review.action === 'copy') {
        const checked = await clubApi.occurrenceDraft(clubId,series.id,item.id,review.revision);
        if (!alive.current) return;
        // The service assigns fresh waypoint IDs on each copy. Its revision check covers the immutable template and selected departure.
        const checkedDraft = chosenDraft(checked.draft);
        const current = editor.snapshot();
        if (!['empty','saved'].includes(current.status) || current.revision !== review.expected) throw Error('Your account draft changed. Review it before replacing it.');
        await editor.replace(checkedDraft,review.expected);
        if (alive.current) navigate('/rides?draft=1');
        return;
      }
      const payload = {expected_revision:review.revision,status:review.action === 'skip' ? 'SKIPPED' : 'PLANNED'};
      if (review.action === 'reschedule') {
        payload.scheduled_at = indiaInstant(time);
        if (!payload.scheduled_at) throw Error('Choose a valid future departure in India time.');
      }
      await clubApi.updateOccurrence(clubId,series.id,item.id,payload);
      if (alive.current) { setReview(null); refresh(); }
    });
  }
  const action = review?.action;
  const labels = {copy:'Review private draft',skip:'Skip this occurrence?',restore:'Restore this occurrence?',reschedule:'Change this departure'};
  return <><div className="club-actions">
    {item.status === 'PLANNED' ? <><button disabled={busy} onClick={e => open(e,'reschedule')}>Reschedule</button>
      <button disabled={busy} onClick={e => open(e,'skip')}>Skip</button><button disabled={busy || Date.parse(item.scheduled_at) <= Date.now()} onClick={e => open(e,'copy')}>Copy to planner</button></> :
      <button disabled={busy || Date.parse(item.scheduled_at) <= Date.now()} onClick={e => open(e,'restore')}>Restore occurrence</button>}
  </div>{!review && error && <p role="alert">{error}</p>}
    {review && <DecisionDialog open title={labels[action]} description={series.title + ' · ' + formatTime(review.scheduled)}
      busy={busy} returnFocusRef={focus} onOpenChange={open => { if (!open) { setReview(null); setError(''); } }}
      confirmLabel={action === 'copy' ? (review.existing ? 'Replace existing draft and open planner' : 'Save private draft and open planner') : 'Confirm occurrence change'}
      confirmDisabled={outdated} error={outdated ? 'This occurrence changed. Close and reopen it to review the latest version.' : error} onConfirm={confirm}>
      {action === 'copy' && <><p>{review.preview.title} · Private ride · Invitations off</p>
        {review.existing && <p>Your saved draft “{review.previous}” will be replaced.</p>}
        <ol>{review.preview.waypoints.map(point => <li key={point.id}>{point.name || 'Unnamed stop'}</li>)}</ol></>}
      {action === 'reschedule' && <label>New departure (India time)<input type="datetime-local" required value={time} onChange={e => setTime(e.target.value)} /></label>}
      {action === 'skip' && <p>Skip this week only. Any ride already published from it stays on its own schedule.</p>}
    </DecisionDialog>}</>;
}

export default function ClubSeries({ clubId, userId, manager, onAccessChange }) {
  const [create,setCreate] = useState(false), [notice,setNotice] = useState(''), [pages,setPages] = useState([null]);
  const before = pages[pages.length-1];
  const onDenied = useRef(onAccessChange); onDenied.current = onAccessChange;
  const series = useQuery({queryKey:['club-series',userId,clubId,before],queryFn:({signal}) => clubApi.series(clubId,signal,before),
    retry:false, gcTime:0, staleTime:0, refetchInterval:15000});
  useEffect(() => { if ([401,403,404].includes(series.error?.status)) onDenied.current(); },[series.errorUpdatedAt,series.error]);
  return <section className="club-section"><h2>Weekly ride plans</h2>
    {series.isPending ? <p role="status">Loading weekly plans…</p> : series.isError ? <p role="alert">Weekly plans are unavailable. <button onClick={() => series.refetch()}>Retry plans</button></p> :
      <>{!series.data?.length && <p>No weekly plans yet.</p>}
        {manager && <><button type="button" aria-expanded={create} onClick={() => setCreate(!create)}>{create ? 'Close new weekly plan' : 'New weekly plan'}</button>
          {create && <CreateSeries clubId={clubId} userId={userId} onCreated={() => { setCreate(false); setNotice('Weekly plan created.'); setPages([null]); if (!before) void series.refetch(); }} />}</>}
        {notice && <p role="status">{notice}</p>}
        {(series.data || []).map(plan => <div className="club-series" key={plan.id}><h3>{plan.title}</h3><ol className="club-list">
          {plan.occurrences.map(item => <li key={item.id} className="club-row"><div>
            <strong>Week {item.number}</strong> · <time dateTime={item.scheduled_at}>{formatTime(item.scheduled_at)}</time> · {item.status === 'SKIPPED' ? 'Skipped' : 'Planned'}</div>
            {manager && <OccurrenceActions clubId={clubId} series={plan} item={item} refresh={() => { void series.refetch(); }} />}</li>)}
        </ol></div>)}
        {(before || series.data?.length === 30) && <nav className="club-actions" aria-label="Weekly plan pages">
          <button disabled={!before} onClick={() => setPages(list => list.slice(0,-1))}>Previous plans</button>
          <span>Page {pages.length}</span><button disabled={series.data?.length !== 30}
            onClick={() => setPages(list => [...list,series.data[series.data.length-1].id])}>More plans</button></nav>}
      </>}
  </section>;
}
