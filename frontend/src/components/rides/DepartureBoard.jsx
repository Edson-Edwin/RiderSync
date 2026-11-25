import React, { useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';
import { Link } from 'react-router-dom';
import { participantId, roleLabel } from '../../lib/rideRoles';
import { useClubOperationsResource } from '../../hooks/useClubOperationsResource';

function BuddyMeeting({rideId,userId}) {
  const { data, failed, reload } = useClubOperationsResource(['departure-buddies',userId,rideId],`/rides/${rideId}/my-buddies`);
  if (failed) return <p role="alert">Buddy details unavailable. <button onClick={reload}>Retry</button></p>;
  if (!data) return <p role="status">Checking buddy assignments…</p>;
  return <><h4>Your buddy</h4>{data.length ? data.map(m=><p key={m.club_id}>Meet <strong>{m.partner_name}</strong>
    {m.landmark ? ' at '+m.landmark : ' at departure'}. <Link to={'/clubs/'+m.club_id}>{m.club_name}</Link></p>) :
    <p>You have no buddy assignment for this ride.</p>}</>;
}
const stateLabel = m => m.departure_confirmed ? (m.left_early ? 'Checked in · Left early' : 'Checked in') : m.left_early ? 'Left early' :
  ({LATE:'Joining later',NOT_GOING:'Not going'}[m.rsvp] || 'Awaiting confirmation');

function Handover({ride,userId}) {
  const path=`/rides/${ride.id}/departure-board`;
  const {data,failed,reload,write,busy,error}=useClubOperationsResource(['departure-board',userId,ride.id],path);
  const attempt = useRef(null);
  if (failed) return <p role="alert">Departure board unavailable. <button onClick={reload}>Retry</button></p>;
  if (!data) return <p role="status">Loading departure board…</p>;
  const name = id => {
    if (!id) return 'Unassigned';
    if (id === userId) return 'You';
    const m = ride.participants?.find(p=>participantId(p)===id);
    return m?.full_name || m?.fullName || (ride.creator_id===id && ride.creator_name) || 'Rider '+id.slice(0,8);
  };
  const delegates=data.members.filter(m=>['CO_LEADER','SWEEP'].includes(m.role));
  async function assign(event) {
    event.preventDefault(); const form=event.currentTarget;
    const body=Object.fromEntries(new FormData(form)), signature=JSON.stringify(body);
    if (attempt.current?.signature!==signature) attempt.current={signature,id:uuid()};
    if (await write(path+'/follow-ups/'+attempt.current.id,'PUT',body)) {
      form.reset(); attempt.current=null;
    }
  }
  return <>
    <p><strong>{data.checked_in} checked in · {data.joining_later} joining later · {data.awaiting_confirmation} awaiting confirmation</strong></p>
    <ul className="roll-call-list">{data.members.map(m=><li key={m.user_id}>
      <strong>{name(m.user_id)}</strong> · {roleLabel(m.role)} · {stateLabel(m)}
      <div className="roll-call-progress">RSVP · {({UNKNOWN:'No reply',GOING:'Going',LATE:'Late',NOT_GOING:'Not going'})[m.rsvp]}</div></li>)}</ul>
    <h4>Follow-ups</h4>
    {!data.follow_ups.length && <p>No follow-ups assigned.</p>}
    <ul className="roll-call-list">{data.follow_ups.map(t=><li key={t.id}>
      <strong>{t.resolved ? 'Done' : 'Open'} · {name(t.rider_id)}</strong>
      <p>{t.note}</p><span>Assigned to {name(t.assignee_id)}</span>
      {data.writable && (data.can_assign || t.assignee_id===userId) && <button disabled={busy}
        onClick={()=>write(path+'/follow-ups/'+t.id+'/resolution','PUT',{resolved:!t.resolved})}>{t.resolved ? 'Reopen follow-up' : 'Mark done'}</button>}
      {data.can_assign && !t.resolved && delegates.length>0 && <label className="roll-call-field">Reassign follow-up<select
        value={t.assignee_id || ''} disabled={busy} onChange={e=>write(path+'/follow-ups/'+t.id+'/assignee','PUT',{assignee_id:e.target.value})}>
        <option value="" disabled>Choose assignee</option>{delegates.map(m=><option key={m.user_id} value={m.user_id}>{name(m.user_id)} · {roleLabel(m.role)}</option>)}
      </select></label>}
    </li>)}</ul>
    {data.can_assign && (delegates.length ? <form onSubmit={assign}>
      <label className="roll-call-field">Follow up with<select required name="rider_id" defaultValue=""><option disabled value="">Choose rider</option>
        {data.members.map(m=><option key={m.user_id} value={m.user_id}>{name(m.user_id)}</option>)}</select></label>
      <label className="roll-call-field">Assign to<select required name="assignee_id" defaultValue=""><option disabled value="">Choose co-leader or sweep</option>
        {delegates.map(m=><option key={m.user_id} value={m.user_id}>{name(m.user_id)} · {roleLabel(m.role)}</option>)}</select></label>
      <label className="roll-call-field">Follow-up note<input required maxLength={400} name="note"/></label>
      <button disabled={busy}>Assign follow-up</button>
    </form> : <p>A co-leader or sweep must accept their ride role before they can take a follow-up.</p>)}
    {error && <p role="alert">{error}</p>}
  </>;
}
export default function DepartureBoard({ride,userId,leader}) {
  const [open,setOpen]=useState(false);
  return <section className="ride-details-section ride-leadership ride-roll-call">
    <h3>{leader ? 'Departure board and handover' : 'Departure buddy'}</h3>
    <button aria-expanded={open} onClick={()=>setOpen(!open)}>{open ? 'Hide departure details' : 'Show departure details'}</button>
    {open && <><BuddyMeeting rideId={ride.id} userId={userId}/>{leader && <Handover ride={ride} userId={userId}/>}</>}
  </section>;
}
