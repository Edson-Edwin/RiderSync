import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useClubOperationsResource } from '../../hooks/useClubOperationsResource';

const fields = [
  ['landmark', 'Meeting landmark'], ['signals', 'Riding signals'], ['pace', 'Group pace'],
  ['overtaking', 'Overtaking policy'], ['separation', 'What to do if separated'],
];

function BuddyRequests({ clubId, ride, userId, landmark }) {
  const path = `/rides/clubs/${clubId}/welcome/rides/${ride.id}/buddies`;
  const { data, write, error, busy, failed, reload } = useClubOperationsResource(['club-buddies',userId,clubId,ride.id],path);
  if (failed) return <p role="alert">Buddy requests are unavailable. <button onClick={reload}>Retry</button></p>;
  if (!data) return <p role="status">Loading buddy requests…</p>;
  const mine = data.requests.find(p => p.rider_id === userId || p.buddy_id === userId);
  const partner = mine && (mine.rider_id === userId ? mine.buddy_name : mine.rider_name);
  const requests = data.requests.filter(p => !p.buddy_id && p.rider_id !== userId);
  return <div>
    {mine ? <>
      <p>{partner ? <>Meet <strong>{partner}</strong>{landmark ? ` at ${landmark}` : ' at the ride departure'}.</> : 'Your buddy request is open.'}</p>
      <button disabled={busy} onClick={() => write(path+'/requests/me','DELETE')}>{mine.buddy_id && mine.buddy_id === userId ? 'Release buddy assignment' : 'Cancel my request'}</button>
    </> : data.can_request && <button disabled={busy} onClick={() => write(path+'/requests/me','PUT')}>Request a first-ride buddy</button>}
    {data.can_accept && requests.length > 0 && <><p>Experienced members can volunteer to meet a new rider at departure.</p>
      <ul>{requests.map(r => <li key={r.rider_id}>{r.rider_name}{' '}
        <button disabled={busy} onClick={() => write(path+'/requests/'+r.rider_id+'/accept','PUT')}>Be {r.rider_name}’s buddy</button></li>)}</ul></>}
    <p><Link to={'/rides/'+ride.id}>Open ride details</Link></p>
    {error && <p role="alert">{error}</p>}
  </div>;
}

function WelcomeContent({ clubId, userId }) {
  const path = `/rides/clubs/${clubId}/welcome`;
  const { data, write, error, busy, failed, reload } = useClubOperationsResource(['club-welcome',userId,clubId],path);
  const [editing,setEditing] = useState(false), [rideId,setRideId] = useState('');
  if (failed) return <p role="alert">Welcome card unavailable. <button onClick={reload}>Retry</button></p>;
  if (!data) return <p role="status">Loading welcome card…</p>;
  const { card, rides, can_edit: manager, linkable_rides: linkable } = data;
  const ride = rides.find(r=>r.id===rideId) || rides[0];
  async function saveCard(e) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    if (await write(path,'PUT',body)) setEditing(false);
  }
  async function linkRide(e) {
    e.preventDefault();
    const next=new FormData(e.currentTarget).get('ride');
    if (await write(path+'/rides/'+next,'PUT')) setRideId(next);
  }
  return <>
    {card ? <dl>{fields.map(([id,label]) => <React.Fragment key={id}><dt>{label}</dt><dd>{card[id]}</dd></React.Fragment>)}</dl> :
      <p>The club hasn’t added a welcome card yet.</p>}
    {manager && (editing ? <form onSubmit={saveCard}>
      {fields.map(([id,label]) => <label key={id}>{label}<input required maxLength={400} name={id} defaultValue={card?.[id] || ''}/></label>)}
      <div className="club-actions"><button disabled={busy}>Save welcome card</button><button type="button" disabled={busy} onClick={()=>setEditing(false)}>Cancel</button></div>
    </form> : <button onClick={()=>setEditing(true)}>{card ? 'Edit welcome card' : 'Create welcome card'}</button>)}
    <h3>First-ride buddies</h3>
    {manager && linkable?.length>0 && <form onSubmit={linkRide}><label>Offer buddy matching on a ride you lead
      <select required name="ride" defaultValue=""><option value="" disabled>Select a ride</option>{linkable.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
      <button disabled={busy}>Link club ride</button></form>}
    {ride ? <><label>Club ride<select value={ride.id} onChange={e=>setRideId(e.target.value)}>
      {rides.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label>
      <BuddyRequests key={ride.id} clubId={clubId} ride={ride} userId={userId} landmark={card?.landmark}/></>
      : <p>Join a linked club ride to request a buddy or volunteer.</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export default function ClubWelcome({clubId,userId}) {
  const [open,setOpen] = useState(false);
  return <section className="club-section"><h2>First-ride welcome</h2>
    <button aria-expanded={open} onClick={()=>setOpen(!open)}>{open ? 'Close welcome card' : 'Open welcome card and buddies'}</button>
    {open && <WelcomeContent key={userId+':'+clubId} clubId={clubId} userId={userId}/>}
  </section>;
}
