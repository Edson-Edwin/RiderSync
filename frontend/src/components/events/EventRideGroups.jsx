import React,{useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {eventTripApi} from '../../eventTripApi';
import TripRidePicker from './TripRidePicker';
import DecisionDialog from '../core/DecisionDialog';
import './EventTrip.css';

export default function EventRideGroups({eventId,userId}) {
  const [page,setPage]=useState(0);
  const client = useQueryClient(), prefix=['event-ride-groups',userId,eventId], key=[...prefix,page];
  const feed = useQuery({queryKey:key,queryFn:({signal})=>eventTripApi.groups(eventId,page,signal),retry:false,gcTime:0,refetchOnMount:'always'});
  const [picker,setPicker] = useState(false), [review,setReview] = useState(null), [error,setError] = useState(''), [notice,setNotice] = useState(''), [busy,setBusy] = useState(false);
  const alive=useRef(false), lock=useRef(false), focus=useRef(null);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const data=feed.data;
  async function act() {
    if (!review || lock.current) return;
    lock.current=true;setBusy(true);setError('');setNotice('');
    try {
      await client.cancelQueries({queryKey:key,exact:true});
      const updated=await eventTripApi.act(eventId,review.id,review.action,review.rev);
      if (!alive.current) return;
      await client.cancelQueries({queryKey:key,exact:true});
      if (!alive.current) return;
      client.removeQueries({queryKey:prefix,type:'inactive'});client.setQueryData([...prefix,updated.page || 0],updated);setPage(updated.page || 0);setReview(null);setPicker(false);setNotice(review.success);
    } catch(e) {
      if (alive.current) {setError(e.message || 'Could not confirm this change.');setReview(null);void feed.refetch();}
    } finally {lock.current=false;if (alive.current) setBusy(false);}
  }
  function ask(button,id,action,rev,title,description,success) {
    focus.current=button;setError('');setNotice('');setReview({id,action,rev,title,description,success});
  }
  if (feed.isError) return <section className="event-trip"><h2>Event riding groups</h2><p>Riding groups are unavailable. <button onClick={() => feed.refetch()}>Retry groups</button></p></section>;
  if (!feed.isFetchedAfterMount || !data) return <p role="status">Loading event riding groups…</p>;
  const groups=(data.groups || []).filter(g=>g.can_lead || data.organizer || (data.attending && g.state==='LISTED'));
  return <section className="event-trip"><h2>Event riding groups</h2>
    {groups.length ? <ul>{groups.map(g=><li key={g.ride_id}><strong>{g.title}</strong> · {g.privacy} · {g.state}
      <p>{g.scheduled_at ? new Date(g.scheduled_at).toLocaleString() : 'Departure time unknown'}</p>
      <div className="trip-actions">{g.state==='LISTED' && (g.privacy==='PUBLIC' || g.can_lead || g.my_membership==='ACCEPTED') &&
        <Link to={'/rides/'+encodeURIComponent(g.ride_id)}>View ride</Link>}
      {g.state==='LISTED' && data.attending && g.privacy==='PRIVATE' && !g.can_lead && (!g.my_membership || g.my_membership==='NONE') &&
        <button onClick={e=>ask(e.currentTarget,g.ride_id,'request-invite',g.revision,'Request an invitation?','The leader of '+g.title+' will review your request.','Invitation requested.')}>Request ride invitation</button>}
      {g.my_membership && g.my_membership!=='NONE' && <span>Ride membership · {g.my_membership}</span>}
      {data.organizer && g.state==='PROPOSED' && <button onClick={e=>ask(e.currentTarget,g.ride_id,'approve',g.revision,'List this ride for attendees?',g.title+' will be visible in this event’s riding groups.','Ride listed for attendees.')}>Approve group</button>}
      {(data.organizer || g.can_lead) && ['PROPOSED','LISTED'].includes(g.state) && <button onClick={e=>ask(e.currentTarget,g.ride_id,'withdraw',g.revision,'Withdraw this event listing?','The ride and its existing memberships continue independently.','Event listing withdrawn.')}>Withdraw listing</button>}
      </div></li>)}</ul> : <p>{data.attending || data.organizer ? 'No riding groups to show yet.' : 'Confirmed attendees can view listed riding groups.'}</p>}
    {(page>0 || data.has_more) && <nav aria-label="Event riding group pages"><button disabled={!page || busy} onClick={()=>setPage(page-1)}>Previous groups</button>
      <span> Page {page+1} </span><button disabled={!data.has_more || busy} onClick={()=>setPage(page+1)}>Next groups</button></nav>}
    <button onClick={()=>setPicker(!picker)} aria-expanded={picker}>{picker?'Close proposal':'Propose a ride you own'}</button>
    {picker && <TripRidePicker userId={userId} ownedOnly onChoose={ride=>{
      const existing=groups.find(g=>g.ride_id===ride.id);
      if (existing && existing.state!=='WITHDRAWN') {setError('This ride already has an event listing.');return;}
      ask(document.activeElement,ride.id,'propose',existing?.revision || 0,'Propose this ride?',ride.title+' will be submitted for organizer approval. Confirmed attendees can see its title, departure and privacy after approval.','Proposal submitted.');
    }} />}
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {review && <DecisionDialog open title={review.title} description={review.description} busy={busy} returnFocusRef={focus}
      onOpenChange={open=>{if(!open)setReview(null);}} confirmLabel="Confirm" onConfirm={act} />}
  </section>;
}
