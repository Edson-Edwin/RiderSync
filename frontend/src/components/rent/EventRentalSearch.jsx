import React, {useState} from 'react';
import {Link} from 'react-router-dom';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {eventsApi} from '../../api';
import {useNearbyBikesPageQuery} from '../../rentApi';
import {canPlanEventRental,initialRentalReview,locationChoice,rentalReviewKey,reviewTimeError,validRentalContext} from '../../lib/eventRentalSearch';
import AppPagination from '../core/AppPagination';
import LocationSearchAutocomplete from '../LocationSearchAutocomplete';
import BikeCard from './BikeCard';
import './EventRentalSearch.css';

function NearEventResults({review,routeState,page,onPageChange}) {
  const context = routeState.eventRental;
  const params = {lat:review.place.latitude,lon:review.place.longitude,radius:review.radius,pricing:review.pricing,sort:'distance',page,limit:12};
  const results = useNearbyBikesPageQuery(params,{queryKey:['rental-event-results',context.userId,context.key,params],retry:false,gcTime:0});
  if (results.isPending || results.isPlaceholderData) return <p role="status">Looking for nearby rentals…</p>;
  if (results.isError) return <p role="alert">Couldn’t load nearby rentals. <button onClick={() => results.refetch()}>Retry area search</button></p>;
  return <section><h2>Bikes near {review.place.name}</h2><p>Listings match your search area. Open a bike to check availability for your pickup and return times.</p>
    {!results.data?.data.length && <p>No bikes found for these filters.</p>}
    <div className="event-rental-results">{results.data?.data.map(bike => <BikeCard key={bike.id} listing={bike} detailState={routeState} />)}</div>
    <AppPagination page={page+1} pageCount={results.data?.pageCount || 0} onPageChange={next=>onPageChange(next-1)} label="Event rental results" /></section>;
}
function Review({context,event,initial,fingerprint}) {
  const client = useQueryClient(), key = rentalReviewKey(context);
  // Keep reviewed filters in account-scoped memory across a trip to a listing.
  const {data:stored} = useQuery({queryKey:key,queryFn:()=>null,enabled:false,gcTime:30*60*1000});
  const restored = stored?.fingerprint === fingerprint ? stored : null;
  const [fields,setFields] = useState(restored?.fields || initial), [applied,setApplied] = useState(restored?.applied || null);
  const [page,setPage] = useState(restored?.page || 0), [picker,setPicker] = useState(false), [error,setError] = useState('');
  function edit(change) {
    const next = {...fields,...change};
    setFields(next); setApplied(null); setPage(0); setError('');
    client.setQueryData(key,{fingerprint,fields:next,applied:null,page:0});
  }
  function submit(e) {
    e.preventDefault();
    const message = !locationChoice(fields.place) ? 'Choose a search area before looking for rentals.' : reviewTimeError(fields.pickup,fields.dropoff);
    if (message) {setError(message);return;}
    setApplied(fields);setPage(0);setError('');
    client.setQueryData(key,{fingerprint,fields,applied:fields,page:0});
  }
  return <><Link to={'/events/'+encodeURIComponent(context.eventId)}>Back to event</Link>
    <h1>Find a rental for {event.title}</h1><p>Review the search area and optional rental times. Times are shown in your local time zone.</p>
    <form onSubmit={submit}><fieldset><legend>Search area</legend>
      <p>{fields.place ? fields.place.name : 'Choose a city or area.'}</p>
      <button type="button" onClick={() => setPicker(value => !value)}>{picker ? 'Close location search' : 'Choose another location'}</button>
      {picker && <LocationSearchAutocomplete onSelect={value => {edit({place:locationChoice(value)});setPicker(false);}} onCancel={() => setPicker(false)} />}
    </fieldset>
    <div className="event-rental-fields">
      <label>Suggested pickup<input type="datetime-local" value={fields.pickup} onChange={e => edit({pickup:e.target.value})} /></label>
      <label>Suggested return<input type="datetime-local" value={fields.dropoff} onChange={e => edit({dropoff:e.target.value})} /></label>
      <label>Distance<select value={fields.radius} onChange={e => edit({radius:Number(e.target.value)})}>
        {[5,10,25,50,100].map(km => <option key={km} value={km*1000}>{km} km</option>)}</select></label>
      <label>Rental rate<select value={fields.pricing} onChange={e => edit({pricing:e.target.value})}>
        <option value="ALL">All rates</option><option value="HOURLY">Hourly</option><option value="DAILY">Daily</option><option value="MONTHLY">Monthly</option></select></label>
    </div>
    <button type="submit">Search bikes in this area</button>{error && <p role="alert">{error}</p>}</form>
    {applied && <NearEventResults review={applied} routeState={{eventRental:context}} page={page} onPageChange={n => {
      setPage(n);client.setQueryData(key,{fingerprint,fields,applied,page:n});
    }} />}</>;
}

function AuthorizedEventSearch({context}) {
  const event = useQuery({queryKey:['events','detail',context.eventId,context.userId],
    queryFn:({signal}) => eventsApi.getEvent(context.eventId,{signal}),retry:false,gcTime:0,refetchOnMount:'always'});
  if (event.isError || (event.isFetchedAfterMount && !canPlanEventRental(event.data))) return <><p role="alert">This event rental plan is unavailable for this account.</p>
    <Link to="/events">View events</Link></>;
  if (!event.isFetchedAfterMount) return <p role="status">Checking event access…</p>;
  const initial = initialRentalReview(event.data), fingerprint = JSON.stringify(initial);
  return <Review key={fingerprint} context={context} event={event.data} initial={initial} fingerprint={fingerprint} />;
}
export default function EventRentalSearch({state,userId}) {
  const context = validRentalContext(state,userId);
  return <div className="event-rental-search">{context ? <AuthorizedEventSearch key={context.key} context={context} /> :
    <><h1>Event rental search</h1><p>Open the event with the account you used to join.</p><Link to="/events">View events</Link></>}</div>;
}
