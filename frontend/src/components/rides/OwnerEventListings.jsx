import React, {useEffect,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {eventTripApi} from '../../eventTripApi';
import DecisionDialog from '../core/DecisionDialog';

function Listings({rideId,userId}) {
  const [page,setPage] = useState(0), [choice,setChoice] = useState(null);
  const [notice,setNotice] = useState(''), [error,setError] = useState(''), [busy,setBusy] = useState(false);
  const alive = useRef(false), lock = useRef(false), focus = useRef(null);
  const client = useQueryClient();
  const prefix = ['owner-event-listings',userId,rideId], key = [...prefix,page];
  const query = useQuery({queryKey:key,queryFn:({signal})=>eventTripApi.ownerListings(rideId,page,signal),retry:false,gcTime:0,refetchOnMount:'always'});
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  async function withdraw() {
    if (lock.current || !choice) return;
    lock.current=true;setBusy(true);setError('');setNotice('');
    try {
      await eventTripApi.act(choice.event_id,rideId,'withdraw',choice.revision);
      if (!alive.current) return;
      await client.cancelQueries({queryKey:prefix});
      if (!alive.current) return;
      // Mark every page stale. Refetch only the owner's ledger; the event may have disappeared.
      await client.invalidateQueries({queryKey:prefix,refetchType:'none'});
      if (!alive.current) return;
      client.removeQueries({queryKey:['event-ride-groups',userId,choice.event_id],type:'inactive'});
      setChoice(null);setNotice('Listing consent withdrawn.');
      if(page) setPage(0); else void query.refetch();
    } catch (err) {
      if (alive.current) {
        setChoice(null);
        setError(err.status===409 ? 'This listing changed. Refresh and review its current revision.' :
          'Could not confirm withdrawal. Refresh the list to check its current status.');
        void query.refetch();
      }
    } finally {lock.current=false;if(alive.current)setBusy(false);}
  }
  if (query.isError) return <div role="alert">{error || 'Your event listing permissions are unavailable.'} <button onClick={()=>query.refetch()}>Retry listing permissions</button></div>;
  if (!query.isFetchedAfterMount || !query.data) return <p role="status">Checking listing permissions…</p>;
  const rows=query.data.listings || [];
  return <>{notice && <p role="status">{notice}</p>}{error && <p role="alert">{error}</p>}
    <p>Withdraw permission directly from this ride, including when you can no longer open the event.</p>
    {rows.length ? <ul>{rows.map(item=><li key={item.event_id}>Event reference {item.event_id}{' '}
      <button disabled={busy || query.isFetching} onClick={e=>{focus.current=e.currentTarget;setError('');setChoice(item);}}>Withdraw permission</button></li>)}</ul> :
      <p>No active listing permissions on this page.</p>}
    {(page>0 || query.data.has_more) && <nav aria-label="Event listing permission pages">
      <button disabled={!page || busy} onClick={()=>setPage(page-1)}>Previous permissions</button> Page {page+1}{' '}
      <button disabled={!query.data.has_more || busy} onClick={()=>setPage(page+1)}>Next permissions</button></nav>}
    <button disabled={query.isFetching || busy} onClick={()=>query.refetch()}>Refresh permissions</button>
    {choice && <DecisionDialog open title="Withdraw this event listing?" description={'Event reference '+choice.event_id+'. The ride and existing memberships continue independently.'}
      confirmLabel="Withdraw listing consent" busy={busy} confirmDisabled={!rows.some(r=>r.event_id===choice.event_id && r.revision===choice.revision)}
      onOpenChange={open=>{if(!open)setChoice(null);}} returnFocusRef={focus} onConfirm={withdraw} />}</>;
}
export default function OwnerEventListings({rideId,userId}) {
  const [open,setOpen]=useState(false);
  return <section className="ride-details-section"><h3>Event listing permissions</h3><button type="button" aria-expanded={open}
    onClick={()=>setOpen(!open)}>{open ? 'Close listing permissions' : 'Manage event listings'}</button>
    {open && <Listings rideId={rideId} userId={userId} />}</section>;
}
