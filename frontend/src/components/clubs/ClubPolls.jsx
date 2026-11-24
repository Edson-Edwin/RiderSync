import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { v4 as uuid } from 'uuid';
import { RidesAPI } from '../../api';
import { clubApi } from '../../clubApi';
import { formatTime, indiaInstant } from './ClubSeries';

const privateQuery = { retry: false, gcTime: 0, staleTime: 0, refetchInterval: 15000 };
const statusLabels = { OPEN: 'Voting open', CLOSED: 'Voting closed', CONFIRMED: 'Plan confirmed' };
const accessErrors = [401, 403, 404];

function useSubmission(onAccessChange) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function submit(request, onSuccess) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await request();
      if (!result?.poll?.id) throw Error('Could not confirm the change. Retry the same request.');
      if (live.current) await onSuccess(result);
    } catch (error) {
      if (live.current) {
        setError(error.message || 'Could not confirm the change. Try again.');
        if (accessErrors.includes(error.status)) onAccessChange();
      }
    } finally {
      running.current = false;
      if (live.current) setBusy(false);
    }
  }
  return { busy, error, setError, submit };
}

function CreatePoll({ clubId, onCreated, refreshClub }) {
  const attempt = useRef(null);
  const { busy, error, setError, submit } = useSubmission(refreshClub);
  function create(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      title: data.get('title').trim(),
      deadline: indiaInstant(data.get('deadline')),
      departures: data.getAll('departure').map(indiaInstant),
      routes: data.getAll('route').map(route => route.trim()),
    };
    if (!payload.deadline || payload.departures.some(date => !date || date <= payload.deadline)) {
      setError('Set a future deadline before both departure options.');
      return;
    }
    const signature = JSON.stringify(payload);
    if (attempt.current?.signature !== signature) attempt.current = { signature, id: uuid() };
    void submit(() => clubApi.createPoll(clubId, { ...payload, request_id: attempt.current.id }), onCreated);
  }
  return <form onSubmit={create} className="club-series-form">
    <h3>New ride poll</h3>
    <div className="club-fields">
      <label>Poll title<input name="title" required maxLength={80} /></label>
      <label>Voting deadline (India time)<input name="deadline" type="datetime-local" required /></label>
    </div>
    <div className="club-fields">
      {[1, 2].map(number => <label key={number}>Departure {number} (India time)
        <input name="departure" type="datetime-local" required /></label>)}
      {[1, 2].map(number => <label key={number}>Route {number}
        <input name="route" required maxLength={100} /></label>)}
    </div>
    <button disabled={busy}>Open voting</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function Vote({ detail, clubId, update, refreshClub }) {
  const response = detail.my_response;
  const [decision, setDecision] = useState(response?.decision || 'VOTE');
  const [available, setAvailable] = useState(response?.available_departures || []);
  const [route, setRoute] = useState(response?.route_choice ?? '');
  const { busy, error, submit } = useSubmission(refreshClub);
  function save(event) {
    event.preventDefault();
    const payload = {
      decision,
      available_departures: decision === 'VOTE' ? available : [],
      route_choice: decision === 'VOTE' && route !== '' ? Number(route) : null,
    };
    void submit(() => clubApi.respondToPoll(clubId, detail.poll.id, payload), update);
  }
  return <form onSubmit={save}>
    <div className="club-fields">
      <label>Your response<select value={decision} onChange={e => setDecision(e.target.value)}>
        <option value="VOTE">Share my availability</option>
        <option value="ABSTAIN">Abstain</option>
        <option value="UNAVAILABLE">Can’t attend</option>
      </select></label>
      {decision === 'VOTE' && <><fieldset className="club-poll-times">
        <legend>Departures I can make</legend>
        {detail.departures.map((date, index) => <label key={date}><input type="checkbox"
          checked={available.includes(index)} onChange={e => {
            const checked = e.target.checked;
            setAvailable(prior => checked ? [...prior, index] : prior.filter(option => option !== index));
          }} />{formatTime(date)}</label>)}
      </fieldset>
      <label>Preferred route<select value={route} onChange={e => setRoute(e.target.value)}>
        <option value="">No preference</option>
        {detail.routes.map((label, index) => <option value={index} key={label}>{label}</option>)}
      </select></label></>}
    </div>
    <button disabled={busy || (decision === 'VOTE' && !available.length)}>{response ? 'Update response' : 'Save response'}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function ConfirmPlan({ detail, clubId, userId, update, refreshClub }) {
  const [departure, setDeparture] = useState(''), [page, setPage] = useState(0);
  const [rideId, setRideId] = useState('');
  const { busy, error, submit } = useSubmission(refreshClub);
  const query = useQuery({
    queryKey: ['club-poll-owned-rides', userId, detail.poll.id, page],
    queryFn: ({ signal }) => RidesAPI.listPage({ mineOnly: true, view: 'upcoming', page, limit: 24 }, { signal }),
    enabled: departure !== '', retry: false, gcTime: 0,
  });
  const eligible = query.data?.data?.filter(ride => (
    (ride.creator_id || ride.creatorId) === userId && (ride.privacy || '').toUpperCase() === 'PRIVATE'
      && Date.parse(ride.scheduled_at || ride.scheduledAt) === Date.parse(detail.departures[departure])
  )) || [];
  const selectedRide = eligible.find(ride => ride.id === rideId);
  function confirm(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!selectedRide) return;
    const payload = { departure_choice: Number(departure), route_choice: Number(data.get('route')), ride_id: rideId };
    void submit(() => clubApi.confirmPoll(clubId, detail.poll.id, payload), update);
  }
  return <form onSubmit={confirm} className="club-series-form">
    <h4>Confirm the ride plan</h4>
    <p>Choose the final plan. Club members receive standard ride invitations, excluding riders who said they can’t attend.</p>
    <div className="club-fields">
      <label>Final departure<select required value={departure} onChange={e => {
        setDeparture(e.target.value); setRideId(''); setPage(0);
      }}>
        <option value="">Choose a departure</option>
        {detail.departures.map((date, index) => <option key={date} value={index} disabled={Date.parse(date) <= Date.now()}>
          {formatTime(date)}
        </option>)}
      </select></label>
      <label>Final route<select name="route" required defaultValue="">
        <option value="">Choose a route</option>
        {detail.routes.map((label, index) => <option value={index} key={label}>{label}</option>)}
      </select></label>
      {departure !== '' && <label>Published private ride<select required value={rideId} onChange={e => setRideId(e.target.value)}>
        <option value="">Choose the ride with this departure</option>
        {eligible.map(ride => <option key={ride.id} value={ride.id}>{ride.title}</option>)}
      </select></label>}
    </div>
    {departure !== '' && <>
      {query.isPending && <p role="status">Looking for your rides…</p>}
      {query.isError && <p role="alert">Couldn’t load your upcoming rides. <button type="button" onClick={() => query.refetch()}>Retry</button></p>}
      {query.isSuccess && !eligible.length && <p>There’s no matching private ride on this page.
        {' '}<Link to="/rides?draft=1">Open the planner</Link> to publish the chosen route at this departure.</p>}
      {(page > 0 || query.data?.pageCount > 1) && <nav className="club-actions" aria-label="Upcoming rides pages">
        <button type="button" disabled={!page} onClick={() => { setRideId(''); setPage(page - 1); }}>Previous rides</button>
        <span>Page {page + 1}</span>
        <button type="button" disabled={page + 1 >= (query.data?.pageCount || 0)} onClick={() => { setRideId(''); setPage(page + 1); }}>More rides</button>
      </nav>}
    </>}
    {selectedRide && <p><Link to={`/rides/${encodeURIComponent(rideId)}`}>Review the selected ride</Link>{' '}
      before confirming that it follows the chosen route.</p>}
    <button disabled={busy || !selectedRide}>Confirm plan and invite riders</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function PollDetail({ clubId, userId, id, manager, refreshClub, refreshPolls }) {
  const [message, setMessage] = useState('');
  const onAccessChange = useRef(refreshClub);
  onAccessChange.current = refreshClub;
  const query = useQuery({
    queryKey: ['club-poll', userId, clubId, id],
    queryFn: ({ signal }) => clubApi.poll(clubId, id, signal),
    ...privateQuery,
  });
  useEffect(() => {
    if (accessErrors.includes(query.error?.status)) onAccessChange.current();
  }, [query.error]);
  async function update(notice) {
    // Refetch membership and the account-scoped poll before presenting a saved result.
    await Promise.all([query.refetch(), refreshPolls(), refreshClub()]);
    setMessage(notice);
  }
  if (query.isPending) return <p role="status">Loading ride poll…</p>;
  if (query.isError || !query.data?.poll) return <p role="alert">Ride poll unavailable. <button type="button" onClick={() => query.refetch()}>Retry</button></p>;
  const detail = query.data;
  const status = detail.poll.status;
  return <article className="club-series">
    <h3>{detail.poll.title}</h3>
    <p>{detail.responded} of {detail.members} club members responded.</p>
    {manager && status !== 'CONFIRMED' && detail.missing?.length > 0 &&
      <p>Waiting for {detail.missing.map(member => member.display_name).join(', ')}.</p>}
    <h4>Departure availability</h4>
    <ul>{detail.departures.map((date, index) => <li key={date}>{formatTime(date)} · {detail.departure_votes[index]} available</li>)}</ul>
    <h4>Route votes</h4>
    <ul>{detail.routes.map((label, index) => <li key={label}>{label} · {detail.route_votes[index]} votes</li>)}</ul>
    {message && <p role="status">{message}</p>}
    {status === 'CONFIRMED' ? <>
      <h4>Confirmed plan</h4>
      <p>{formatTime(detail.departures[detail.chosen_departure])} · {detail.routes[detail.chosen_route]}</p>
      {detail.ride_id ? <Link to={`/rides/${encodeURIComponent(detail.ride_id)}`}>View confirmed ride</Link>
        : ['INVITED', 'WAITLISTED', 'REQUESTED'].includes(detail.my_ride_status) && <Link to="/rides">Open rides and invitations</Link>}
    </> : <>
      {status === 'OPEN'
        ? <Vote key={JSON.stringify(detail.my_response)} detail={detail} clubId={clubId} refreshClub={refreshClub}
          update={() => update('Response saved.')} />
        : <p>Voting has ended. The organizer can confirm the plan.</p>}
      {manager && <ConfirmPlan detail={detail} clubId={clubId} userId={userId} refreshClub={refreshClub}
        update={() => update('Club plan confirmed.')} />}
    </>}
  </article>;
}

function PollPanel({ clubId, userId, manager, refreshClub }) {
  const [id, setId] = useState(null), [create, setCreate] = useState(false);
  const [pages, setPages] = useState([null]);
  const onAccessChange = useRef(refreshClub);
  onAccessChange.current = refreshClub;
  const before = pages.at(-1);
  const query = useQuery({
    queryKey: ['club-polls', userId, clubId, before],
    queryFn: ({ signal }) => clubApi.polls(clubId, before, signal),
    ...privateQuery,
  });
  useEffect(() => {
    if (accessErrors.includes(query.error?.status)) onAccessChange.current();
  }, [query.error]);
  const polls = query.data?.polls || [];
  function changePage(next) { setId(null); setPages(next); }
  return <>
    {query.isPending ? <p role="status">Loading ride polls…</p> : query.isError
      ? <p role="alert">Couldn’t load ride polls. <button type="button" onClick={() => query.refetch()}>Retry</button></p>
      : <>
        {manager && <button type="button" aria-expanded={create} onClick={() => setCreate(!create)}>
          {create ? 'Close new ride poll' : 'New ride poll'}
        </button>}
        {manager && create && <CreatePoll clubId={clubId} refreshClub={refreshClub} onCreated={async result => {
          setCreate(false); setPages([null]); setId(result.poll.id);
          await Promise.all([query.refetch(), refreshClub()]);
        }} />}
        {!polls.length && <p>No ride polls yet.</p>}
        <ul className="club-list">{polls.map(poll => <li key={poll.id} className="club-row">
          <button type="button" aria-pressed={id === poll.id} onClick={() => setId(id === poll.id ? null : poll.id)}>{poll.title}</button>
          <span>{statusLabels[poll.status]} · <time dateTime={poll.deadline}>{formatTime(poll.deadline)}</time></span>
        </li>)}</ul>
        {(before || query.data?.has_more) && <nav className="club-actions" aria-label="Ride poll pages">
          <button type="button" disabled={!before} onClick={() => changePage(pages.slice(0, -1))}>Previous polls</button>
          <span>Page {pages.length}</span>
          <button type="button" disabled={!query.data?.has_more} onClick={() => changePage([...pages, polls.at(-1).id])}>More polls</button>
        </nav>}
        {id && <PollDetail key={id} clubId={clubId} userId={userId} id={id} manager={manager}
          refreshClub={refreshClub} refreshPolls={query.refetch} />}
      </>}
  </>;
}

export default function ClubPolls(props) {
  const [open, setOpen] = useState(false);
  return <section className="club-section">
    <div className="club-section-title"><h2>Ride polls</h2>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide ride polls' : 'Show ride polls'}</button>
    </div>
    {open && <PollPanel {...props} />}
  </section>;
}
