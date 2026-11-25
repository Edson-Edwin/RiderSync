import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { v4 as uuid } from 'uuid';
import { clubApi } from '../../clubApi';
import DecisionDialog from '../core/DecisionDialog';
import ClubSeries from './ClubSeries';
import ClubPolls from './ClubPolls';
import ClubWelcome from './ClubWelcome';
import ClubDutyPanel from './ClubDutyPanel';
import ClubRouteLibrary from './ClubRouteLibrary';
import ClubIncidents from './ClubIncidents';
import ClubLedger from './ClubLedger';
import './ClubWorkspace.css';

const statuses = { ACCEPTED: 'Member', INVITED: 'Invited', REQUESTED: 'Request pending', REMOVED: 'Removed' };
const roles = { OWNER: 'Owner', ORGANIZER: 'Organizer', MEMBER: 'Member' };
const frequencies = { ALL: 'All updates', DAILY: 'Daily digest', MUTED: 'Muted' };
const privateQueries = { retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: true };

function PageButtons({ page, next, onChange, label }) {
  if (!page && !next) return null;
  return <nav className="club-actions" aria-label={label}>
    <button type="button" disabled={!page} onClick={() => onChange(page - 1)}>Previous</button>
    <span>Page {page + 1}</span><button type="button" disabled={!next} onClick={() => onChange(page + 1)}>Next</button>
  </nav>;
}

function ClubList({ mine = false, userId }) {
  const [search, setSearch] = useState(''), [q, setQ] = useState(''), [page, setPage] = useState(0);
  const query = useQuery({ queryKey: ['clubs', mine ? 'mine' : 'discover', userId || 'public', q, page],
    queryFn: ({ signal }) => mine ? clubApi.mine(page, signal) : clubApi.discover(q, page, signal), ...privateQueries });
  return <section className="club-section"><div className="club-section-title"><h2>{mine ? 'My clubs and invitations' : 'Discover clubs'}</h2>
    <button type="button" disabled={query.isFetching} onClick={() => query.refetch()}>{mine ? 'Refresh my clubs' : 'Refresh directory'}</button></div>
    {!mine && <form className="club-actions" onSubmit={e => { e.preventDefault(); setQ(search.trim()); setPage(0); }}>
      <label>Club name<input type="search" maxLength={80} value={search} onChange={e => setSearch(e.target.value)} /></label>
      <button type="submit">Search</button></form>}
    {query.isPending ? <p role="status">Loading clubs…</p> : query.isError ?
      <p role="alert">Couldn’t load clubs. <button type="button" onClick={() => query.refetch()}>Retry</button></p> :
      <>{query.data?.clubs?.length ? <ul className="club-list">{query.data.clubs.map(c =>
        <li key={c.id}><Link to={`/clubs/${encodeURIComponent(c.id)}`} state={{clubName:c.name}}>{c.name}</Link>{userId && <span>
          {c.my_status === 'ACCEPTED' ? roles[c.my_role] || 'Member' : statuses[c.my_status]}</span>}</li>)}</ul> :
        <p>{mine ? 'You have no clubs or invitations yet.' : 'No clubs match this search.'}</p>}
        <PageButtons page={page} next={query.data?.has_more} onChange={setPage} label={mine ? 'My clubs pages' : 'Discover clubs pages'} /></>}
  </section>;
}

function CreateClub({ userId }) {
  const navigate = useNavigate(), client = useQueryClient();
  const [name, setName] = useState(''), [busy,setBusy] = useState(false), [error,setError] = useState('');
  const attempt = useRef(null), pending = useRef(false), live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  async function create(event) {
    event.preventDefault();
    if (pending.current) return;
    const clean = name.trim();
    if (clean.length < 2 || clean.length > 80) { setError('Enter a club name with 2–80 characters.'); return; }
    if (attempt.current?.name !== clean) attempt.current = { name: clean, id: uuid() };
    pending.current = true; setBusy(true); setError('');
    try {
      const club = await clubApi.create(clean, attempt.current.id);
      if (!live.current) return;
      if (!club?.id) throw Error('Could not confirm club creation. Retry the same name.');
      client.setQueryData(['clubs','detail',userId,club.id],club);
      void client.invalidateQueries({ queryKey: ['clubs','mine',userId] });
      void client.invalidateQueries({ queryKey: ['clubs','discover'] });
      navigate(`/clubs/${encodeURIComponent(club.id)}`);
    } catch (e) { setError(e.message || 'Could not create the club.'); }
    finally { pending.current = false; setBusy(false); }
  }
  return <details className="club-section"><summary>Create a club</summary><form onSubmit={create}>
    <label>Public club name<input required minLength={2} maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
    <p>Anyone can find the club name. Accepted members can see the roster.</p>
    <button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create club'}</button>{error && <p role="alert">{error}</p>}
  </form></details>;
}

function ClubDetail({ id, userId, onSignIn }) {
  const client = useQueryClient(), navigate = useNavigate();
  const queryKey = ['clubs','detail',userId || 'public',id];
  const query = useQuery({ queryKey, queryFn: ({ signal }) => clubApi.get(id,signal), ...privateQueries, refetchInterval:15000 });
  const [email, setEmail] = useState('');
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [notice,setNotice] = useState('');
  const [decision,setDecision] = useState(null);
  const lock = useRef(false), focus = useRef(null);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const detail = query.data;
  const accepted = Boolean(userId && detail?.my_status === 'ACCEPTED' && !query.isError);
  const manager = accepted && ['OWNER','ORGANIZER'].includes(detail.my_role);
  const canReview = manager || (accepted && detail.my_duties?.includes('MEMBERSHIP'));
  const owner = manager && detail.my_role === 'OWNER';
  const members = accepted && Array.isArray(detail.members) ? detail.members : [];
  async function change(task, message) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await client.cancelQueries({ queryKey, exact: true });
      const result = await task();
      if (!active.current) return false;
      if (result?.id !== id) throw Error('Could not confirm the club change.');
      await client.cancelQueries({ queryKey, exact: true });
      if (!active.current) return false;
      client.setQueryData(queryKey, result);
      if (result.my_status !== 'ACCEPTED') client.removeQueries({ queryKey: ['club-series',userId,id] });
      void client.invalidateQueries({ queryKey: ['clubs','mine',userId] });
      void client.invalidateQueries({ queryKey: ['clubs','discover'] });
      setNotice(message); return true;
    } catch (e) {
      if (active.current) { setError(e.message || 'Could not confirm the change.'); void query.refetch(); }
      return false;
    } finally { lock.current = false; if (active.current) setBusy(false); }
  }
  function ask(event, title, description, task, success, exit = false) {
    focus.current = event.currentTarget; setError(''); setDecision({ title, description, task, success, exit, previousRole:detail.my_role });
  }
  const membership = action => clubApi.membership(id,action);
  const moderate = (member,action) => clubApi.moderate(id,member.user_id,action);
  const pendingMember = m => m.status === 'REQUESTED' || (manager && m.status === 'INVITED');
  function memberRow(m) {
    const name = m.display_name || 'Club rider';
    const canReviewRequest = canReview && m.status === 'REQUESTED' && m.user_id !== userId;
    const eligible = manager && m.user_id !== userId && m.role !== 'OWNER' && (owner || m.role === 'MEMBER');
    return <li key={m.user_id} className="club-row"><div><strong>{name}</strong> <span>{m.status === 'ACCEPTED' ? roles[m.role] : statuses[m.status]}</span></div>
      {(eligible || canReviewRequest) && <div className="club-actions">
        {canReviewRequest && <><button type="button" disabled={busy} onClick={() => change(() => moderate(m,'approve'),'Join request approved.')}>Approve {name}</button>
          <button type="button" disabled={busy} onClick={e => ask(e,'Decline join request?',name,() => moderate(m,'reject'),'Join request declined.')}>Decline {name}</button></>}
        {owner && m.status === 'ACCEPTED' && <><button type="button" disabled={busy} onClick={e => ask(e,
          m.role === 'ORGANIZER' ? 'Remove organizer role?' : 'Make this member an organizer?',name,
          () => moderate(m,m.role === 'ORGANIZER' ? 'demote' : 'promote'),'Club role updated.')}>{m.role === 'ORGANIZER' ? 'Demote' : 'Promote'} {name}</button>
          <button type="button" disabled={busy || detail.transfer_offered_to === m.user_id} onClick={e => ask(e,'Offer club ownership?',
            `${name} can accept or decline. You remain owner until they accept, then you become an organizer.${detail.transfer_pending ? ' This replaces the current offer.' : ''}`,
            () => moderate(m,'transfer'),'Ownership offered. Waiting for the rider to accept.')}>Offer ownership to {name}</button></>}
        {['ACCEPTED','INVITED'].includes(m.status) && <button type="button" disabled={busy} onClick={e => ask(e,
          m.status === 'INVITED' ? 'Revoke this invitation?' : 'Remove this club member?',name,() => moderate(m,'remove'),'Club membership updated.')}>
          {m.status === 'INVITED' ? 'Revoke invitation for' : 'Remove'} {name}</button>}
      </div>}
    </li>;
  }
  if (query.isPending) return <p role="status">Loading club…</p>;
  if (query.isError || !detail) return <p role="alert">Club details are unavailable. <button type="button" onClick={() => query.refetch()}>Retry club</button></p>;
  return <>
    <header><Link to="/clubs">All clubs</Link><h1>{detail.name}</h1></header>
    {!userId ? <button type="button" onClick={onSignIn}>Sign in to request membership</button> : <>
      {detail.my_status === 'INVITED' ? <section><h2>Your invitation</h2><div className="club-actions">
        <button disabled={busy} onClick={() => change(() => membership('accept'),'Invitation accepted.')}>Accept invitation</button>
        <button disabled={busy} onClick={() => change(() => membership('decline'),'Invitation declined.')}>Decline invitation</button></div></section> :
        detail.my_status === 'REQUESTED' ? <p>Your join request is pending. <button disabled={busy} onClick={() => change(() => membership('withdraw'),'Request withdrawn.')}>Withdraw request</button></p> :
        detail.my_status === 'REMOVED' ? <p>An organizer must invite you to rejoin.</p> :
        !accepted && <button disabled={busy} onClick={() => change(() => membership('request'),'Join request sent.')}>Request to join</button>}
    </>}
    {notice && <p role="status">{notice}</p>}{error && !decision && <p role="alert">{error}</p>}
    {accepted && <>
      <p>Your role · {roles[detail.my_role] || 'Member'}</p>
      {detail.my_ownership_offer && !owner && <section className="club-section"><h2>Club ownership offer</h2>
        <p>The current owner has offered you responsibility for this club.</p><div className="club-actions">
          <button disabled={busy} onClick={e => ask(e,'Accept club ownership?',
            'You will become the owner and control organizer roles. The current owner will become an organizer.',
            () => membership('accept-transfer'),'You are now the club owner.')}>Accept ownership</button>
          <button disabled={busy} onClick={() => change(() => membership('decline-transfer'),'Ownership offer declined.')}>Decline ownership</button></div></section>}
      {owner && detail.transfer_pending && <section className="club-section"><h2>Pending ownership offer</h2>
        <p>Waiting for {members.find(m => m.user_id === detail.transfer_offered_to)?.display_name || 'the invited member'} to respond.</p>
        <button disabled={busy} onClick={() => change(() => membership('cancel-transfer'),'Ownership offer cancelled.')}>Cancel ownership offer</button></section>}
      <section className="club-section"><h2>Club members</h2><ul className="club-list">{members.filter(m => m.status === 'ACCEPTED').map(memberRow)}</ul></section>
      {canReview && <section className="club-section"><h2>{manager ? 'Invitations and join requests' : 'Join requests'}</h2>
        {manager && <form className="club-actions" onSubmit={async e => { e.preventDefault(); if (await change(() => clubApi.invite(id,email.trim()),'Invitation saved for this account.')) setEmail(''); }}>
          <label>Rider account email<input type="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} /></label>
          <button type="submit" disabled={busy}>Invite rider</button>
        </form>}
        {members.some(pendingMember) ? <ul className="club-list">{members.filter(pendingMember).map(memberRow)}</ul> :
          <p>{manager ? 'No pending invitations or requests.' : 'No pending requests.'}</p>}
      </section>}
      <ClubWelcome clubId={id} userId={userId} />
      <ClubRouteLibrary club={detail} userId={userId} />
      <ClubDutyPanel club={detail} userId={userId} />
      <ClubIncidents clubId={id} userId={userId} members={members} />
      <ClubLedger clubId={id} userId={userId} members={members} />
      <ClubSeries clubId={id} userId={userId} manager={manager} onAccessChange={() => query.refetch()} />
      <ClubPolls key={`${id}:${userId}`} clubId={id} userId={userId} manager={manager} refreshClub={() => query.refetch()} />
      <section className="club-section"><h2>Club updates</h2>
        <label>Notification frequency<select value={detail.notification_frequency || 'ALL'} disabled={busy} onChange={e => {
          const value = e.target.value; void change(() => clubApi.frequency(id,value),'Notification preference saved.');
        }}>{Object.entries(frequencies).map(([value,label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        {detail.notices?.length ? <ul>{detail.notices.map(n => <li key={n.id}>{n.message} <time dateTime={n.created_at}>{new Date(n.created_at).toLocaleString()}</time></li>)}</ul> : <p>No club updates to show.</p>}
      </section>
      {owner ? (members.some(m => m.status === 'ACCEPTED' && m.user_id !== userId)
        ? <p>Another accepted member must accept ownership before you can leave.</p>
        : <button type="button" disabled={busy} onClick={e => ask(e,'Dissolve this club?',
          'This removes the club, its weekly plans, invitations and join requests. Previously published rides remain available.',
          () => membership('dissolve'),'Club dissolved.',true)}>Dissolve club</button>) :
        <button type="button" disabled={busy} onClick={e => ask(e,'Leave this club?', 'You will lose access to its roster, updates and weekly rides.',
          () => membership('leave'),'You left the club.',true)}>Leave club</button>}
    </>}
    {decision && accepted && detail.my_role === decision.previousRole && <DecisionDialog open title={decision.title} description={decision.description} busy={busy} error={error}
      returnFocusRef={focus} confirmLabel="Confirm change" onOpenChange={open => { if (!open) setDecision(null); }}
      onConfirm={async () => { if (await change(decision.task,decision.success)) { setDecision(null); if (decision.exit) navigate('/clubs'); } }} />}
  </>;
}

export default function ClubWorkspace({ userId, onSignIn }) {
  const { clubId } = useParams();
  const location = useLocation();
  if (clubId && !userId) return <div className="club-workspace"><Link to="/clubs">All clubs</Link>
    <h1>{location.state?.clubName || 'Riding club'}</h1><button type="button" onClick={onSignIn}>Sign in to request membership</button></div>;
  return <div className="club-workspace">{clubId ? <ClubDetail key={JSON.stringify([userId,clubId])} id={clubId} userId={userId} onSignIn={onSignIn} /> :
    <><h1>Riding clubs</h1>{userId ? <><CreateClub userId={userId} /><ClubList userId={userId} mine /></> :
      <p>Sign in to create a club or request membership. <button type="button" onClick={onSignIn}>Sign in</button></p>}
      <ClubList userId={userId} /></>}</div>;
}
