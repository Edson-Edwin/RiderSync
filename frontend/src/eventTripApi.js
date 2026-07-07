import {apiFetch} from './api';
const trip = id => '/rides/me/event-trips/' + encodeURIComponent(id);
const groups = id => '/rides/event-groups/' + encodeURIComponent(id);
export const eventTripApi = {
  list: (page,signal) => apiFetch('/rides/me/event-trips?page='+page,{signal},0),
  get: (id,signal) => apiFetch(trip(id),{signal},0),
  save: (id,body) => apiFetch(trip(id),{method:'PUT',body:JSON.stringify(body)},0),
  discard: (id,revision) => apiFetch(trip(id)+'?expected_revision='+encodeURIComponent(revision),{method:'DELETE'},0),
  ownerListings: (rideId,page,signal) => apiFetch('/rides/'+encodeURIComponent(rideId)+'/event-listings?page='+page,{signal},0),
  groups: (id,page,signal) => apiFetch(groups(id)+'?page='+page,{signal},0),
  act: (eventId,rideId,action,revision) => apiFetch(groups(eventId)+'/'+encodeURIComponent(rideId)+'/'+encodeURIComponent(action),
    {method:'POST',body:JSON.stringify({expected_revision:revision})},0),
};
