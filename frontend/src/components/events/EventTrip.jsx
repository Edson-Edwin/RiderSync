import React,{useEffect,useRef,useState} from 'react';
import {Link,useParams} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {eventTripApi} from '../../eventTripApi';
import {RentalBookingsAPI} from '../../rentApi';
import {eventRentalState} from '../../lib/eventRentalSearch';
import TripRidePicker from './TripRidePicker';
import DecisionDialog from '../core/DecisionDialog';
import './EventTrip.css';

const time = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Unknown';
const labels = {event:'Event',ride:'Group ride',rental:'Rental booking'};
function Leg({kind,leg}) {
  const label = labels[kind];
  if (!leg) return <section><h2>{label}</h2><p>No {label.toLowerCase()} linked.</p></section>;
  if (leg.availability!=='AVAILABLE') return <section><h2>{label}</h2><p>{leg.availability==='UNAVAILABLE' ? 'Source temporarily unavailable.' : 'You no longer have access to this source.'}</p></section>;
  return <section><h2>{label}</h2><strong>{leg.title || label}</strong> · {leg.status || 'Status unknown'}
    {kind==='event' ? <><p>Starts {time(leg.start_at)} · Ends {time(leg.end_at)}</p>
      <p>Venue · {leg.venue || 'Unknown'}</p><p>Your RSVP · {leg.rsvp_status || 'No registration'}</p>
      <Link to={'/events/'+encodeURIComponent(leg.id)}>View event</Link></> :
      kind==='ride' ? <><p>Departs {leg.departure_mode==='IMMEDIATE' ? 'on the leader’s signal' : time(leg.scheduled_at)} · Estimated return {time(leg.estimated_return_at)}</p>
        <p>Meeting point · {leg.meeting_point || 'Unknown'}</p><Link to={'/rides/'+encodeURIComponent(leg.id)}>View ride</Link></> :
        <><p>Pickup {time(leg.start_at)} · Return {time(leg.end_at)}</p><p>Pickup location · {leg.pickup_location || 'Unknown'}</p>
          <Link to={'/rent/bookings/'+encodeURIComponent(leg.id)}>View rental booking</Link></>}
  </section>;
}
function BookingPicker({userId,onChoose}) {
  const bookings=useQuery({queryKey:['rent','bookings','me',userId],queryFn:()=>RentalBookingsAPI.mine(),retry:false,gcTime:0,refetchOnMount:'always'});
  if (bookings.isError) return <p role="alert">Couldn’t load your rental bookings. <button onClick={()=>bookings.refetch()}>Retry bookings</button></p>;
  if (!bookings.isFetchedAfterMount) return <p role="status">Loading your bookings…</p>;
  const mine=(bookings.data || []).filter(b=>b.renterUserId===userId);
  return <section><h3>Your rental bookings</h3>{mine.length ? <ul>{mine.map(b=><li key={b.id}><button onClick={()=>onChoose(b)}>{b.bikeTitle || 'Rental booking'} · {b.status} · {time(b.startTime)}</button></li>)}</ul> :
    <p>No rental bookings on this account.</p>}</section>;
}

function Itinerary({eventId,userId}) {
  const client=useQueryClient(), key=['event-trip',userId,eventId];
  const view=useQuery({queryKey:key,queryFn:({signal})=>eventTripApi.get(eventId,signal),retry:false,gcTime:0,refetchOnMount:'always'});
  const [edit,setEdit]=useState(null),[picker,setPicker]=useState(''),[remove,setRemove]=useState(null);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false),alive=useRef(false),focus=useRef(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const current=view.data;
  function startEdit() {
    setError('');setNotice('');setPicker('');
    setEdit({revision:current.revision,ride:current.ride?.id || null,rideLabel:current.ride?.title || 'Linked ride',
      rental:current.rental?.id || null,rentalLabel:current.rental?.title || 'Linked rental booking'});
  }
  async function change(deleting) {
    if(lock.current) return;
    lock.current=true;setBusy(true);setError('');setNotice('');
    try {
      await client.cancelQueries({queryKey:key,exact:true});
      const next=deleting ? await eventTripApi.discard(eventId,remove) : await eventTripApi.save(eventId,{expected_revision:edit.revision,ride_id:edit.ride,booking_id:edit.rental});
      if(!alive.current) return;
      await client.cancelQueries({queryKey:key,exact:true});
      if(!alive.current) return;
      client.setQueryData(key,next);void client.invalidateQueries({queryKey:['event-trips',userId]});setPicker('');setRemove(null);setEdit(null);
      setNotice(deleting?'Private itinerary removed.':'Private itinerary saved.');
    } catch(e) {
      if(alive.current){setRemove(null);setError(e.status===409?'This itinerary changed elsewhere. Review the latest version before saving.':e.message || 'Could not confirm your itinerary change.');void view.refetch();}
    } finally {lock.current=false;if(alive.current)setBusy(false);}
  }
  if (view.isError) return <p role="alert">Your private event itinerary is unavailable. <button onClick={()=>view.refetch()}>Retry itinerary</button></p>;
  if (!view.isFetchedAfterMount || !current) return <p role="status">Checking itinerary sources…</p>;
  const stale=edit && edit.revision!==current.revision;
  const changedSources=current.checks?.some(check=>['EVENT_CHANGED','RIDE_CHANGED','RENTAL_CHANGED'].includes(check.code));
  const eventRental=current.event?.availability==='AVAILABLE' && current.event.rsvp_status==='GOING' && !['COMPLETED','CANCELLED','DRAFT'].includes(current.event.status);
  return <div className="event-trip event-trip-page"><Link to="/my-event-trips">My event trips</Link><h1>My event itinerary</h1>
    <p>Only you can see this itinerary. Each registration, ride membership and booking keeps its own status.</p>
    <button onClick={()=>view.refetch()} disabled={busy || view.isFetching}>Refresh statuses</button>
    {['event','ride','rental'].map(kind=><Leg key={kind} kind={kind} leg={current[kind]} />)}
    {eventRental && <Link to="/rent/bikes" state={eventRentalState(userId,eventId)}>Find a rental for this event</Link>}
    <section><h2>Timing checks</h2>{current.checks?.length ? <ul>{current.checks.map(check=><li key={check.code}><strong>{check.level==='CONFLICT'?'Conflict':check.level==='CHECK'?'Check':'Information'}</strong> · {check.message}</li>)}</ul> :
      <p>No timing checks to display.</p>}</section>
    {notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    {!edit ? <div className="trip-actions"><button disabled={busy} onClick={startEdit}>{current.saved ? (changedSources?'Review source changes':'Edit linked items') : 'Plan this trip'}</button>
      {current.saved && <button disabled={busy} onClick={e=>{focus.current=e.currentTarget;setRemove(current.revision);}}>Remove itinerary</button>}</div> :
      <section><h2>Choose itinerary items</h2>
        {stale ? <p role="alert">Your saved links changed. <button onClick={startEdit}>Review latest links</button></p> :
          <>{['ride','rental'].map(kind=><div key={kind}><h3>{labels[kind]}</h3><p>{edit[kind] ? (edit[kind]===current[kind]?.id && current[kind]?.availability!=='AVAILABLE' ? 'Linked source unavailable' : edit[kind+'Label']) : 'None selected'}</p>
            <div className="trip-actions"><button disabled={busy} onClick={()=>setPicker(picker===kind?'':kind)}>Choose {labels[kind].toLowerCase()}</button>
              {edit[kind] && <button disabled={busy} onClick={()=>{setEdit({...edit,[kind]:null});setPicker('');}}>Unlink {labels[kind].toLowerCase()}</button>}</div></div>)}
            {picker==='ride' && <TripRidePicker userId={userId} onChoose={r=>{setEdit({...edit,ride:r.id,rideLabel:r.title});setPicker('');}} />}
            {picker==='rental' && <BookingPicker userId={userId} onChoose={b=>{setEdit({...edit,rental:b.id,rentalLabel:b.bikeTitle || 'Rental booking'});setPicker('');}} />}
            <button disabled={busy} onClick={()=>change(false)}>{changedSources?'Save reviewed details':'Save itinerary'}</button></>}
        <button disabled={busy} onClick={()=>{setEdit(null);setPicker('');setError('');}}>Cancel edits</button>
      </section>}
    {remove!==null && <DecisionDialog open title="Remove this private itinerary?" description="Your event registration, ride membership and rental booking continue independently."
      busy={busy} confirmDisabled={remove!==current.revision} confirmLabel="Remove itinerary" returnFocusRef={focus}
      onOpenChange={open=>{if(!open)setRemove(null);}} onConfirm={()=>change(true)} />}
  </div>;
}
export default function EventTrip({userId}) {
  const {id}=useParams();
  return <Itinerary key={userId+'-'+id} eventId={id} userId={userId} />;
}
