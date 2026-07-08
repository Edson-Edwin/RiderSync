import React,{useEffect,useRef,useState} from 'react';
import {Link,useParams} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {opsApi} from './opsApi';
import {EventGate,EventPass} from './EventGate';
import DecisionDialog from '../../core/DecisionDialog';
import './EventOps.css';

const permissions={OWNER:'Organizer',COHOST:'Co-host',CHECK_IN:'Check-in volunteer',INVITED:'Invited',NONE:'Attendee'};
const identifier=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const privateQuery={retry:false,gcTime:0,refetchOnMount:'always',refetchOnWindowFocus:true};
function Pages({page,setPage,more,label}) {
  if(!page && !more)return null;
  return <nav aria-label={label}><button disabled={!page} onClick={()=>setPage(page-1)}>Previous page</button>
    <span> Page {page+1} </span><button disabled={!more} onClick={()=>setPage(page+1)}>Next page</button></nav>;
}
function useDecision(afterChange) {
  const [choice,setChoice]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const focus=useRef(null),alive=useRef(false),locked=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  function ask(e,title,hint,submit) {focus.current=e.currentTarget;setError('');setChoice({title,hint,submit});}
  async function confirm() {
    if(locked.current || !choice) return;
    locked.current=true;setBusy(true);setError('');
    try {await choice.submit();if(alive.current){setChoice(null);await afterChange();}}
    catch(e) {if(alive.current){setChoice(null);setError(e.message || 'Change unconfirmed. Refresh to check the latest status.');await afterChange();}}
    finally {locked.current=false;if(alive.current)setBusy(false);}
  }
  const dialog=choice && <DecisionDialog open title={choice.title} description={choice.hint} confirmLabel="Confirm change"
    returnFocusRef={focus} onOpenChange={open=>{if(!open)setChoice(null);}} onConfirm={confirm} busy={busy}/>;
  return {busy,ask,dialog,error};
}

function ExportGuests({eventId}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),request=useRef(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  async function download() {
    if(request.current)return;
    const controller=new AbortController();request.current=controller;setBusy(true);setError('');
    try {
      const rows=['guest_ref,status,checked_in'],seen=new Set();
      for(let page=0;;page++){
        const result=await opsApi.exportPage(eventId,page,controller.signal);
        if(controller.signal.aborted)return;
        if(!Array.isArray(result?.guests) || (result.has_more && !result.guests.length))throw Error();
        for(const guest of result.guests){
          if(!/^G-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(guest.guest_ref) || !/^[A-Z_]{1,32}$/.test(guest.status) || typeof guest.checked_in!=='boolean' || seen.has(guest.guest_ref))throw Error();
          seen.add(guest.guest_ref);rows.push([guest.guest_ref,guest.status,guest.checked_in].join(','));
        }
        if(!result.has_more)break;
      }
      const url=URL.createObjectURL(new Blob([rows.join('\r\n')+'\r\n'],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='event-guest-register.csv';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch {if(!controller.signal.aborted)setError('Could not export the complete guest register. Refresh and retry.');}
    finally{if(request.current===controller){request.current=null;setBusy(false);}}
  }
  return <><button disabled={busy} onClick={download}>{busy?'Preparing CSV…':'Export guest register (CSV)'}</button>{error && <p role="alert">{error}</p>}</>;
}
function Guests({eventId,userId,owner,refreshRole}) {
  const [page,setPage]=useState(0);
  const query=useQuery({queryKey:['ops-guests',userId,eventId,page],queryFn:({signal})=>opsApi.guests(eventId,page,signal),...privateQuery});
  const action=useDecision(async()=>{await Promise.all([query.refetch(),refreshRole()]);});
  return <section><h2>Guest register</h2>
    {query.isError ? <p role="alert">Guest register unavailable. <button onClick={()=>query.refetch()}>Retry register</button></p> :
      !query.isFetchedAfterMount ? <p role="status">Loading guest register…</p> : <>
        {query.data?.guests?.length ? <ul>{query.data.guests.map(g=><li key={g.user_id}><strong>{g.guest_ref || 'Guest reference unavailable'}</strong> · {g.status} · {g.checked_in?'Admitted':'Not checked in'}
          {!g.checked_in && <div>{g.status==='WAITLISTED' && <button disabled={action.busy} onClick={e=>action.ask(e,'Approve this guest?',
            'The server checks the waitlist order and remaining capacity.',()=>opsApi.guestAction(eventId,g.user_id,'approve'))}>Approve guest</button>}
            {['GOING','WAITLISTED'].includes(g.status) && <button disabled={action.busy} onClick={e=>action.ask(e,'Cancel this registration?',
              'This rider’s entry pass will no longer admit them.',()=>opsApi.guestAction(eventId,g.user_id,'cancel'))}>Cancel guest registration</button>}</div>}</li>)}</ul> : <p>No guests on this page.</p>}
        <Pages page={page} setPage={setPage} more={query.data?.has_more} label="Guest register pages" />
        <button disabled={query.isFetching || action.busy} onClick={()=>query.refetch()}>Refresh guest register</button>
        {owner && <ExportGuests eventId={eventId} />}</>}
    {action.error && <p role="alert">{action.error}</p>}{action.dialog}</section>;
}
function Staff({eventId,userId,refreshRole}) {
  const [page,setPage]=useState(0),[rider,setRider]=useState(''),[role,setRole]=useState('CHECK_IN'),[error,setError]=useState('');
  const query=useQuery({queryKey:['ops-staff',userId,eventId,page],queryFn:({signal})=>opsApi.staff(eventId,page,signal),...privateQuery});
  const action=useDecision(async()=>{await Promise.all([query.refetch(),refreshRole()]);});
  function invite(e) {
    e.preventDefault();const id=rider.trim();
    if(!identifier.test(id) || id.toLowerCase()===userId.toLowerCase()){setError('Enter another rider’s complete account ID.');return;}
    setError('');action.ask(e,'Send this staff invitation?',id+' must accept the '+permissions[role]+' role before using its permissions.',
      async()=>{await opsApi.invite(eventId,id,role);setRider('');});
  }
  return <section><h2>Event staff</h2>
    {query.isError ? <p role="alert">Staff list unavailable. <button onClick={()=>query.refetch()}>Retry staff</button></p> :
      !query.isFetchedAfterMount ? <p role="status">Loading staff…</p> : <>
      <form onSubmit={invite}><label>Rider account ID<input required value={rider} onChange={e=>setRider(e.target.value)} /></label>
        <label>Staff role<select value={role} onChange={e=>setRole(e.target.value)}><option value="CHECK_IN">Check-in volunteer</option><option value="COHOST">Co-host</option></select></label>
        <p>Ask the rider for their account ID from My staff invitations. Volunteers can scan passes. Co-hosts can also manage registrations.</p>
        <button disabled={action.busy}>Invite staff</button></form>
      {query.data?.staff?.length ? <ul>{query.data.staff.map(s=><li key={s.user_id}><strong>{s.user_id}</strong> · {permissions[s.role]} · {s.accepted?'Accepted':'Invitation pending'}
        {s.role!=='OWNER' && <div><button disabled={action.busy} onClick={e=>{
          const next=s.role==='COHOST'?'CHECK_IN':'COHOST';
          action.ask(e,'Change this staff role?',s.user_id+' must accept the new '+permissions[next]+' role. Current permissions end immediately.',()=>opsApi.invite(eventId,s.user_id,next));
        }}>Change role</button><button disabled={action.busy} onClick={e=>action.ask(e,'Revoke staff access?',s.user_id+' will lose event operations access.',
          ()=>opsApi.revoke(eventId,s.user_id))}>Revoke access</button></div>}</li>)}</ul> : <p>No staff invitations on this page.</p>}
      <Pages page={page} setPage={setPage} more={query.data?.has_more} label="Event staff pages" /></>}
    {(error || action.error) && <p role="alert">{error || action.error}</p>}{action.dialog}</section>;
}
export function MyStaffEvents({userId}) {
  const [page,setPage]=useState(0);
  const query=useQuery({queryKey:['ops-mine',userId,page],queryFn:({signal})=>opsApi.mine(page,signal),...privateQuery});
  return <section className="event-ops"><Link to="/events">Events</Link><h1>My event staff invitations</h1>
    <p>Your account ID for staff invitations <code>{userId}</code></p>
    {query.isError ? <p role="alert">Staff events unavailable. <button onClick={()=>query.refetch()}>Retry invitations</button></p> :
      !query.isFetchedAfterMount ? <p role="status">Loading staff invitations…</p> : <>
      {query.data?.events?.length ? <ul>{query.data.events.map(item=><li key={item.event_id}>
        <Link to={'/events/'+encodeURIComponent(item.event_id)+'/ops'}>{item.title || 'Event operations'}</Link> · {permissions[item.role]} · {item.accepted?'Accepted':'Invitation pending'}</li>)}</ul> : <p>No staff events on this page.</p>}
      <Pages page={page} setPage={setPage} more={query.data?.has_more} label="Staff event pages" /></>}</section>;
}
function Operations({eventId,userId}) {
  const client=useQueryClient();
  const query=useQuery({queryKey:['ops-role',userId,eventId],queryFn:({signal})=>opsApi.role(eventId,signal),...privateQuery,refetchInterval:15000});
  const action=useDecision(async()=>{await Promise.all([query.refetch(),client.invalidateQueries({queryKey:['ops-mine',userId]})]);});
  const role=query.data?.role;
  const invitedRole=query.data?.invited_role;
  return <div className="event-ops"><Link to="/my-event-staff">My staff invitations</Link><h1>Event operations</h1>
    {(query.isPaused || query.isError) ? <p role="alert">Event operations unavailable. Reconnect to verify your access. <button onClick={()=>query.refetch()}>Retry event access</button></p> :
      !query.isFetchedAfterMount ? <p role="status">Checking event access…</p> : <>
      <p>Your role · {permissions[role] || 'Unknown'}</p>
      {query.data.guest_ref && <p>Your guest reference <strong>{query.data.guest_ref}</strong>. Give this reference to the organizer for registration questions.</p>}
      {role==='INVITED' && ['COHOST','CHECK_IN'].includes(invitedRole) && <button disabled={action.busy} onClick={e=>action.ask(e,'Accept this staff invitation?',
        'You were invited as '+permissions[invitedRole]+'. '+(invitedRole==='COHOST'?'You can manage guests and scan passes.':'You can scan and verify guest passes.'),
        ()=>opsApi.accept(eventId,invitedRole))}>Accept {permissions[invitedRole]} invitation</button>}
      {['OWNER','COHOST','CHECK_IN'].includes(role) && <EventGate eventId={eventId} userId={userId} />}
      {['OWNER','COHOST'].includes(role) && <Guests eventId={eventId} userId={userId} owner={role==='OWNER'} refreshRole={query.refetch}/>}
      {role==='OWNER' && <Staff eventId={eventId} userId={userId} refreshRole={query.refetch}/>}
      {role==='NONE' && <EventPass eventId={eventId} />}
    </>}
    {action.error && <p role="alert">{action.error}</p>}{action.dialog}
    <p><Link to={'/events/'+encodeURIComponent(eventId)}>View event</Link></p></div>;
}
export default function EventOps({userId}) {
  const {id}=useParams();return <Operations key={userId+id} userId={userId} eventId={id}/>;
}


export function MyEventPass({userId}) {
  const {id}=useParams();
  return <div className="event-ops"><Link to={'/events/'+encodeURIComponent(id)}>Back to event</Link><h1>Free event admission</h1>
    <EventPass key={userId+id} eventId={id}/></div>;
}
