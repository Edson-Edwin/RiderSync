import React from 'react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter,Route,Routes,useLocation} from 'react-router-dom';
import {eventTripApi} from '../../eventTripApi';
import {RidesAPI,eventsApi} from '../../api';
import {RentalBookingsAPI,useNearbyBikesPageQuery,useCreateBookingMutation} from '../../rentApi';
import {useAuth} from '../../context/AuthContext';
import {eventRentalState,canPlanEventRental,localInput} from '../../lib/eventRentalSearch';
import EventRentalSearch from '../rent/EventRentalSearch';
import BikeDetail from '../rent/BikeDetail';
import EventRideGroups from './EventRideGroups';
import EventTrip from './EventTrip';
import EventDetail from './EventDetail';
import MyEventTrips from './MyEventTrips';
import OwnerEventListings from '../rides/OwnerEventListings';

vi.mock('../../eventTripApi',()=>({eventTripApi:{ownerListings:vi.fn(),get:vi.fn(),list:vi.fn(),save:vi.fn(),discard:vi.fn(),groups:vi.fn(),act:vi.fn()}}));
vi.mock('../../api',()=>({eventsApi:{getEvent:vi.fn(),rsvp:vi.fn(),cancelRsvp:vi.fn()},RidesAPI:{listPage:vi.fn()}}));
vi.mock('../../context/AuthContext',()=>({useAuth:vi.fn()}));
const {bike}=vi.hoisted(()=>({bike:{id:'bike1',status:'ACTIVE',make:'Royal Enfield',model:'Classic',bikeTitle:'Classic 350',year:2024,latitude:12,longitude:77,hourlyPrice:100}}));
vi.mock('../../rentApi',async original=>({...await original(),RentalBookingsAPI:{mine:vi.fn()},useNearbyBikesPageQuery:vi.fn(),useBikeDetailQuery:()=>({data:bike}),useCreateBookingMutation:vi.fn()}));
const id='event-one', userId='account-one';
const event={id,title:'Club breakfast',status:'PUBLISHED',rsvp_status:'GOING',start_at:'2099-05-15T05:00:00Z',location:{location_name:'Club gate',latitude:0,longitude:77},end_at:null};
const leg={availability:'AVAILABLE',id,title:event.title,status:event.status,start_at:event.start_at,rsvp_status:'GOING',venue:'Club gate'};
const base={event_id:id,revision:0,saved:false,event:leg,ride:null,rental:null,checks:[]};
const group={ride_id:'ride-one',title:'Dawn riders',privacy:'PRIVATE',state:'LISTED',revision:3,can_lead:false,my_membership:null};
const initialFeed={groups:[group],attending:true,organizer:false,page:0,has_more:false};
const click = label => fireEvent.click(screen.getByRole('button',{name:label}));
function wrap(routes,entry) {
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}>{routes}</MemoryRouter></QueryClientProvider>);
}
const tripRoutes=()=> <Routes><Route path="/my-event-trips" element={<MyEventTrips userId={userId} />} />
  <Route path="/events/:id/trip" element={<EventTrip userId={userId} />} /></Routes>;
beforeEach(()=>{
  vi.resetAllMocks();
  useAuth.mockReturnValue({user:{id:userId,full_name:'Mina'}});
  eventsApi.getEvent.mockResolvedValue(event);eventTripApi.get.mockResolvedValue(base);
  eventTripApi.groups.mockResolvedValue(initialFeed);
  RidesAPI.listPage.mockResolvedValue({data:[],pageCount:0});RentalBookingsAPI.mine.mockResolvedValue([]);
  useNearbyBikesPageQuery.mockImplementation(({startTime,endTime})=>{
    const units=Math.ceil((Date.parse(endTime)-Date.parse(startTime))/3600000);
    const listing=startTime ? {...bike,tripQuote:{currency:'INR',pricingUnit:'HOURLY',unitPrice:100,billableUnits:units,totalAmount:units*100}} : bike;
    return {data:{data:[listing],pageCount:1}};
  });
  useCreateBookingMutation.mockReturnValue({mutateAsync:vi.fn(),reset:vi.fn()});
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({json:async()=>({})}));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('opens a private itinerary from the index even after the event disappears and unlinks a rental without cancelling it',async()=>{
  eventTripApi.list.mockResolvedValue({trips:[{event_id:id,updated_at:'2026-11-01T12:00:00Z'}],has_more:false});
  const revoked={...base,saved:true,revision:7,event:{id,availability:'INACCESSIBLE'},ride:{id:'ride',availability:'UNAVAILABLE'},
    rental:{id:'booking',title:'My rental',availability:'AVAILABLE',status:'CANCELLED'}};
  eventTripApi.get.mockResolvedValue(revoked);
  eventTripApi.save.mockResolvedValue({...revoked,revision:8,rental:null});
  wrap(tripRoutes(),'/my-event-trips');
  const link=await screen.findByRole('link',{name:'Trip event-on'});expect(eventTripApi.get).not.toHaveBeenCalled();fireEvent.click(link);
  await screen.findByText('You no longer have access to this source.');expect(screen.getByText('Source temporarily unavailable.')).toBeVisible();
  click('Edit linked items');click('Unlink rental booking');click('Save itinerary');
  await screen.findByText('Private itinerary saved.');
  expect(eventTripApi.save).toHaveBeenCalledWith(id,{expected_revision:7,ride_id:'ride',booking_id:null});
  expect(RentalBookingsAPI.mine).not.toHaveBeenCalled();expect(eventTripApi.act).not.toHaveBeenCalled();
});

it('only offers own bookings and preserves remote links when another device changes the itinerary',async()=>{
  RentalBookingsAPI.mine.mockResolvedValue([{id:'mine',bikeTitle:'My bike',renterUserId:userId,status:'PENDING'},
    {id:'other',bikeTitle:'Other rider bike',renterUserId:'other',status:'CONFIRMED'}]);
  eventTripApi.save.mockImplementation(async()=>{eventTripApi.get.mockResolvedValue({...base,saved:true,revision:1,ride:{id:'another',availability:'INACCESSIBLE'}});throw Object.assign(Error('stale'),{status:409});});
  wrap(tripRoutes(),'/events/'+id+'/trip');await screen.findByRole('button',{name:'Plan this trip'});click('Plan this trip');click('Choose rental booking');
  const choice=await screen.findByRole('button',{name:/My bike/});expect(screen.queryByText(/Other rider bike/)).toBeNull();fireEvent.click(choice);
  expect(eventTripApi.save).not.toHaveBeenCalled();click('Save itinerary');await screen.findByRole('button',{name:'Review latest links'});
  expect(eventTripApi.save).toHaveBeenCalledTimes(1);expect(screen.queryByRole('button',{name:'Save itinerary'})).toBeNull();
});

it('shows a private group to confirmed attendees and submits an invitation request only after confirmation',async()=>{
  eventTripApi.act.mockResolvedValue({...initialFeed,groups:[{...group,my_membership:'REQUESTED'}]});
  wrap(<EventRideGroups eventId={id} userId={userId} />,'/');await screen.findByText('Dawn riders');
  expect(screen.queryByRole('link',{name:'View ride'})).toBeNull();click('Request ride invitation');
  expect(eventTripApi.act).not.toHaveBeenCalled();click('Confirm');await screen.findByText('Ride membership · REQUESTED');
  expect(eventTripApi.act).toHaveBeenCalledWith(id,'ride-one','request-invite',3);
  expect(screen.queryByRole('button',{name:'Request ride invitation'})).toBeNull();
});

it('hides attendee listings from waitlisted users and filters proposals to owned rides',async()=>{
  eventTripApi.groups.mockResolvedValue({...initialFeed,attending:false});
  RidesAPI.listPage.mockResolvedValue({data:[{id:'mine',title:'My hill ride',creator_id:userId,status:'PLANNED'},{id:'another',title:'Someone else',creator_id:'other'}],pageCount:1});
  eventTripApi.act.mockResolvedValue({attending:false,organizer:false,groups:[{...group,ride_id:'mine',title:'My hill ride',can_lead:true,state:'PROPOSED'}]});
  wrap(<EventRideGroups eventId={id} userId={userId} />,'/');await screen.findByText(/Confirmed attendees can view/);
  expect(screen.queryByText('Dawn riders')).toBeNull();click('Propose a ride you own');
  await screen.findByRole('button',{name:'My hill ride'});expect(screen.queryByRole('button',{name:'Someone else'})).toBeNull();
  click('My hill ride');click('Confirm');await screen.findByText('Proposal submitted.');
  expect(eventTripApi.act).toHaveBeenCalledWith(id,'mine','propose',0);
});

it('organizer approves exactly the reviewed proposal revision and can withdraw a listing',async()=>{
  eventTripApi.groups.mockResolvedValue({...initialFeed,attending:false,organizer:true,groups:[{...group,state:'PROPOSED'}]});
  eventTripApi.act.mockResolvedValueOnce({...initialFeed,organizer:true}).mockResolvedValueOnce({...initialFeed,organizer:true,groups:[]});
  wrap(<EventRideGroups eventId={id} userId={userId} />,'/');await screen.findByRole('button',{name:'Approve group'});
  click('Approve group');click('Confirm');await screen.findByText('Ride listed for attendees.');
  click('Withdraw listing');click('Confirm');await screen.findByText('Event listing withdrawn.');
  expect(eventTripApi.act.mock.calls).toEqual([[id,'ride-one','approve',3],[id,'ride-one','withdraw',3]]);
});

function SearchRoute(){const loc=useLocation();return <EventRentalSearch state={loc.state} userId={userId} />;}
function RentalDetailProbe(){
  const loc=useLocation();
  return <><p data-testid="detail-path">{loc.pathname+loc.search}</p><BikeDetail /></>;
}
function fromEvent(state=eventRentalState(userId,id)){
  return wrap(<Routes><Route path="/rent/bikes" element={<SearchRoute />} /><Route path="/rent/bikes/:id" element={<RentalDetailProbe />} /></Routes>,
    {pathname:'/rent/bikes',state});
}
it('reviews event location and optional dates before geographic search, then carries the rider’s choices into the normal listing',async()=>{
  fromEvent();await screen.findByText('Find a rental for Club breakfast');expect(useNearbyBikesPageQuery).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Suggested pickup')).toHaveValue(localInput(event.start_at));expect(screen.getByLabelText('Suggested return')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Suggested return'),{target:{value:'2099-05-16T15:20'}});
  fireEvent.change(screen.getByLabelText('Distance'),{target:{value:'25000'}});click('Search bikes in this area');
  expect(useNearbyBikesPageQuery.mock.lastCall[0]).toMatchObject({lat:0,lon:77,radius:25000});
  const card=await screen.findByRole('button',{name:/View bike listing Classic 350/});fireEvent.click(card);
  expect(screen.getByTestId('detail-path')).toHaveTextContent('/rent/bikes/bike1');
  expect(screen.getByLabelText('End time')).toHaveValue('15:20');expect(screen.getByRole('button',{name:'Book Now'})).toBeInTheDocument();
  expect(useCreateBookingMutation.mock.results[0].value.mutateAsync).not.toHaveBeenCalled();
  click('Go back');await screen.findByText('Bikes near Club gate');expect(screen.getByLabelText('Distance')).toHaveValue('25000');
});

it('blocks another account or a newly waitlisted rider from using event rental suggestions',async()=>{
  const view=fromEvent(eventRentalState('another',id));expect(screen.getByText(/account you used to join/)).toBeVisible();
  expect(eventsApi.getEvent).not.toHaveBeenCalled();view.unmount();
  eventsApi.getEvent.mockResolvedValue({...event,rsvp_status:'WAITLISTED',is_joined:true});
  fromEvent();await screen.findByText(/unavailable for this account/);expect(useNearbyBikesPageQuery).not.toHaveBeenCalled();
  expect(canPlanEventRental({...event,status:'CANCELLED'})).toBe(false);
});

it('requires a geographic choice when the venue has no coordinates',async()=>{
  eventsApi.getEvent.mockResolvedValue({...event,location:{location_name:'TBC'}});
  fromEvent();await screen.findByRole('button',{name:'Search bikes in this area'});click('Search bikes in this area');
  expect(screen.getByRole('alert')).toHaveTextContent(/Choose a search area/);expect(useNearbyBikesPageQuery).not.toHaveBeenCalled();
});


it('opens the independent rental review from the actual event screen without altering attendance',async()=>{
  eventsApi.getEvent.mockResolvedValue({...event,is_joined:true,attendee_count:1,visibility:'PUBLIC',creator_id:'host',event_type:'MEETUP'});
  wrap(<Routes><Route path="/events/:id" element={<EventDetail />} /><Route path="/rent/bikes" element={<SearchRoute />} /></Routes>,'/events/'+id);
  await screen.findByRole('button',{name:'Find a rental for this event'});click('Find a rental for this event');
  await screen.findByRole('heading',{name:'Find a rental for Club breakfast'});
  expect(eventsApi.rsvp).not.toHaveBeenCalled();expect(eventsApi.cancelRsvp).not.toHaveBeenCalled();
  expect(useNearbyBikesPageQuery).not.toHaveBeenCalled();
});


it('reviews a changed source without requiring different link IDs or acknowledging it just by opening',async()=>{
  const updated={...base,saved:true,revision:4,ride:{id:'ride',availability:'AVAILABLE',title:'My ride',status:'PLANNED'},
    checks:[{code:'RIDE_CHANGED',level:'CHECK',message:'Review the updated ride.'}]};
  eventTripApi.get.mockResolvedValue(updated);
  eventTripApi.save.mockResolvedValue({...updated,revision:5,checks:[]});
  wrap(tripRoutes(),'/events/'+id+'/trip');await screen.findByText(/Review the updated ride/);
  expect(eventTripApi.save).not.toHaveBeenCalled();click('Review source changes');click('Save reviewed details');
  await screen.findByText('Private itinerary saved.');expect(eventTripApi.save).toHaveBeenCalledWith(id,{expected_revision:4,ride_id:'ride',booking_id:null});
});

it('requests zero-based rental pages while displaying the next numbered results page',async()=>{
  useNearbyBikesPageQuery.mockImplementation(()=>({data:{data:[bike],pageCount:3}}));
  fromEvent();await screen.findByRole('button',{name:'Search bikes in this area'});
  fireEvent.change(screen.getByLabelText('Suggested pickup'),{target:{value:''}});click('Search bikes in this area');
  expect(useNearbyBikesPageQuery.mock.lastCall[0].page).toBe(0);
  click('Next page');expect(useNearbyBikesPageQuery.mock.lastCall[0].page).toBe(1);
  click('Next page');expect(useNearbyBikesPageQuery.mock.lastCall[0].page).toBe(2);
  expect(screen.getByRole('button',{name:'Next page'})).toBeDisabled();
});


it('lets the ride owner revoke consent when the event is no longer readable without contacting the event service',async()=>{
  eventTripApi.ownerListings.mockResolvedValueOnce({listings:[{event_id:id,revision:14}],has_more:false})
    .mockResolvedValue({listings:[],has_more:false});
  eventTripApi.act.mockResolvedValue({groups:[]});
  eventsApi.getEvent.mockRejectedValue(Error('Event service down'));
  wrap(<OwnerEventListings rideId="ride-one" userId={userId} />,'/');
  expect(eventTripApi.ownerListings).not.toHaveBeenCalled();click('Manage event listings');
  await screen.findByText('Event reference '+id);click('Withdraw permission');
  expect(eventTripApi.act).not.toHaveBeenCalled();click('Withdraw listing consent');
  await screen.findByText('No active listing permissions on this page.');
  expect(eventTripApi.act).toHaveBeenCalledWith(id,'ride-one','withdraw',14);
  expect(eventTripApi.ownerListings).toHaveBeenCalledTimes(2);expect(eventsApi.getEvent).not.toHaveBeenCalled();expect(eventTripApi.groups).not.toHaveBeenCalled();
});
