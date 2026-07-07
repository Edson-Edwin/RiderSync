import React,{useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {RidesAPI} from '../../api';

export default function TripRidePicker({userId,ownedOnly=false,onChoose}) {
  const [page,setPage] = useState(0), [q,setQ] = useState(''), [input,setInput] = useState('');
  const query = useQuery({queryKey:['event-trip-rides',userId,q,page],queryFn:({signal}) =>
    RidesAPI.listPage({mineOnly:true,view:'all',page,search:q,limit:20},{signal}),retry:false,gcTime:0});
  const rides = (query.data?.data || []).filter(ride => !ownedOnly || ((ride.creator_id || ride.creatorId) === userId && ['PLANNED','PUBLISHED'].includes(ride.status)));
  return <section><h3>{ownedOnly ? 'Choose a ride you own' : 'Choose one of your rides'}</h3>
    <form onSubmit={e => {e.preventDefault();setQ(input.trim());setPage(0);}}>
      <label>Ride title<input value={input} maxLength={200} onChange={e => setInput(e.target.value)} /></label><button>Search rides</button></form>
    {query.isError ? <p role="alert">Couldn’t load your rides. <button onClick={() => query.refetch()}>Retry rides</button></p> :
      query.isPending ? <p role="status">Loading rides…</p> : <>
        {rides.length ? <ul>{rides.map(r => <li key={r.id}><button onClick={() => onChoose(r)}>{r.title}</button> · {r.status}</li>)}</ul> : <p>No eligible rides on this page.</p>}
        {(page>0 || query.data?.pageCount>1) && <nav aria-label="Your ride pages"><button disabled={!page} onClick={() => setPage(page-1)}>Previous rides</button>
          <span> Page {page+1} </span><button disabled={page+1 >= query.data.pageCount} onClick={() => setPage(page+1)}>Next rides</button></nav>}</>}
  </section>;
}
