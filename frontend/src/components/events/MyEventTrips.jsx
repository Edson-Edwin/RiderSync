import React,{useState} from 'react';
import {Link} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {eventTripApi} from '../../eventTripApi';
import './EventTrip.css';
export default function MyEventTrips({userId}) {
  const [page,setPage]=useState(0);
  const list=useQuery({queryKey:['event-trips',userId,page],queryFn:({signal})=>eventTripApi.list(page,signal),gcTime:0,retry:false,refetchOnMount:'always'});
  return <section className="event-trip event-trip-page"><Link to="/events">Events</Link><h1>My event trips</h1>
    {list.isError ? <p role="alert">Couldn’t load your saved trips. <button onClick={()=>list.refetch()}>Retry trips</button></p> :
      !list.isFetchedAfterMount ? <p role="status">Loading your saved trips…</p> : <>
      {list.data?.trips?.length ? <ul>{list.data.trips.map(t=><li key={t.event_id}>
        <Link to={'/events/'+encodeURIComponent(t.event_id)+'/trip'}>Trip {t.event_id.slice(0,8)}</Link> · Updated {new Date(t.updated_at).toLocaleString()}</li>)}</ul> : <p>No saved trips on this page.</p>}
      {(page>0 || list.data?.has_more) && <nav aria-label="Saved trip pages"><button disabled={!page} onClick={()=>setPage(page-1)}>Previous trips</button>
        <span> Page {page+1} </span><button disabled={!list.data.has_more} onClick={()=>setPage(page+1)}>Next trips</button></nav>}</>}
  </section>;
}
