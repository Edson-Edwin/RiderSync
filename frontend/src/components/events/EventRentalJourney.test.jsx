import React from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import {eventsApi} from '../../api';
import {useNearbyBikesPageQuery,useCreateBookingMutation} from '../../rentApi';
import EventDetail from './EventDetail';
import RentLanding from '../rent/RentLanding';
import BikeDetail from '../rent/BikeDetail';
import Navbar from '../Navbar';

const {bike,actor,geo,calendarDay}=vi.hoisted(()=>({
  bike:{id:'bike1',status:'ACTIVE',make:'Royal Enfield',model:'Classic',bikeTitle:'Classic 350',year:2024,latitude:12,longitude:77,hourlyPrice:100},
  actor:{user:{id:'account-one',full_name:'Mina'}},
  geo:{location:null,status:'denied',error:'Location permission was denied.',retry:vi.fn()},
  calendarDay:new Date(2099,0,5),
}));
vi.mock('../../components/arc/lib/use-today',()=>({useToday:()=>calendarDay}));
vi.mock('../../api',()=>({eventsApi:{getEvent:vi.fn()}}));
vi.mock('../../context/AuthContext',()=>({useAuth:()=>actor}));
vi.mock('../../hooks/useGeolocation',()=>({useGeolocation:()=>geo}));
vi.mock('../rent/RentalMap',()=>({default:()=>null}));
vi.mock('../../rentApi',async original=>({...await original(),useNearbyBikesPageQuery:vi.fn(),useBikeDetailQuery:()=>({data:bike}),useCreateBookingMutation:vi.fn()}));
const id='event-one',event={id,title:'Club breakfast',status:'PUBLISHED',rsvp_status:'GOING'};
function wrap(routes,path) {
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{routes}</MemoryRouter></QueryClientProvider>);
}
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('reaches the same hourly booking review in 4 event actions versus 12 manual actions',async()=>{
  // Real controls and router navigation; the rider has declined GPS and has no saved rental input.
  // Count one click, calendar selection, or completed field edit as one action. Exclude network waits.
  const pickup=new Date(2099,0,12,8,30), dropoff=new Date(2099,0,12,18,30);
  eventsApi.getEvent.mockResolvedValue({...event,is_joined:true,attendee_count:1,creator_id:'host',visibility:'PUBLIC',
    start_at:pickup.toISOString(),end_at:dropoff.toISOString(),location:{location_name:'Club gate',latitude:12,longitude:77}});
  const submitBooking=vi.fn();useCreateBookingMutation.mockReturnValue({mutateAsync:submitBooking,reset:vi.fn()});
  const found={data:{data:[bike],total:1,pageCount:1},isSuccess:true};
  const empty={data:{data:[],total:0,pageCount:0},isSuccess:true};
  useNearbyBikesPageQuery.mockImplementation(({lat,lon,startTime,endTime})=>{
    if(lat!==12 || lon!==77) return empty;
    if(!startTime) return found;
    const units=Math.ceil((Date.parse(endTime)-Date.parse(startTime))/3600000);
    return {...found,data:{...found.data,data:[{...bike,tripQuote:{currency:'INR',pricingUnit:'HOURLY',unitPrice:100,billableUnits:units,totalAmount:units*100}}]}};
  });
  vi.stubGlobal('fetch',vi.fn(async url=>({json:async()=>String(url).includes('/search?')?[{lat:'12',lon:'77'}]:{}})));
  for(const mode of ['event','manual']) {
      const actions=[];
      const press=(node,label)=>{expect(node).toBeTruthy();fireEvent.click(node);actions.push(label);};
      const change=(node,value,label)=>{fireEvent.change(node,{target:{value}});actions.push(label);};
      const view=wrap(<><Navbar /><Routes>
        <Route path="/events/:id" element={<EventDetail />} />
        <Route path="/rent" element={<RentLanding />} /><Route path="/rent/bikes" element={<RentLanding />} />
        <Route path="/rent/bikes/:id" element={<BikeDetail />} />
      </Routes></>,'/events/'+id);
      await screen.findByRole('button',{name:'Find a rental for this event'});
      if(mode==='event') {
        press(screen.getByRole('button',{name:'Find a rental for this event'}),'open event search');
        press(await screen.findByRole('button',{name:'Search bikes in this area'}),'confirm event search');
      } else {
        press(screen.getByRole('link',{name:'Rent Bike'}),'open rental marketplace');
        change(await screen.findByPlaceholderText('City, area...'),'Club gate','enter venue');
        press(screen.getByRole('button',{name:'Search',exact:true}),'search venue');
        change(screen.getByLabelText('Search radius'),'10000','set matching 10 km radius');
      }
      press(await screen.findByRole('button',{name:/View bike listing Classic 350/}),'choose bike');
      if(mode==='manual') {
        press(screen.getByRole('button',{name:/^Rental dates:/}),'open calendar');
        const calendar=screen.getByRole('dialog');
        const day=calendar.querySelector('[data-current] [data-date="2099-01-12"]');
        press(day,'choose pickup day');press(day,'choose return day');
        press(within(calendar).getByRole('button',{name:'Apply',exact:true}),'apply dates');
        change(screen.getByLabelText('Start time'),'08:30','enter pickup time');
        change(screen.getByLabelText('End time'),'18:30','enter return time');
      }
      press(screen.getByRole('button',{name:'Book Now'}),'review booking');
      expect(screen.getByText('Review booking request')).toBeVisible();
      expect(screen.getByText(pickup.toLocaleString())).toBeVisible();expect(screen.getByText(dropoff.toLocaleString())).toBeVisible();
      expect(useNearbyBikesPageQuery.mock.calls.some(([params])=>params.lat===12 && params.lon===77 && params.radius===10000)).toBe(true);
      expect(actions).toHaveLength(mode==='event'?4:12);
      expect(submitBooking).not.toHaveBeenCalled();
      view.unmount();useNearbyBikesPageQuery.mockClear();
  }
});
