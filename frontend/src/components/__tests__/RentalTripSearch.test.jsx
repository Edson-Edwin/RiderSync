import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import RentLanding from '../rent/RentLanding';
import BikeDetail from '../rent/BikeDetail';
import { currentTripQuote, checkedTripQuote, tripPeriod } from '../../lib/rentalTrip';
import { RentalListingsAPI, useNearbyBikesPageQuery } from '../../rentApi';
import { apiFetch } from '../../api';

const { request, recheck, availability } = vi.hoisted(() => ({ request:vi.fn(), recheck:vi.fn(), availability:vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({user:{id:'rider',full_name:'Maya'}}) }));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({ location:{latitude:12,longitude:77},placeName:'Bengaluru',status:'ready' }) }));
vi.mock('../rent/RentalMap', () => ({default: () => null}));
vi.mock('../../api', async original => ({...await original(),apiFetch:vi.fn()}));
vi.mock('../../rentApi',async original => {
  const actual = await original();
  return {...actual,RentalListingsAPI:{...actual.RentalListingsAPI,availability},useNearbyBikesPageQuery:vi.fn(),
    useBikeDetailQuery:id => ({data:bikes.find(b=>b.id===id),refetch:recheck}),useCreateBookingMutation:()=>({mutateAsync:request,reset:vi.fn()})};
});

const fields = { pickup:'2099-07-12T08:45',dropoff:'2099-07-12T22:20' };
const interval = tripPeriod(fields);
const base = {make:'Royal Enfield',model:'Classic',year:2024,latitude:12,longitude:77,status:'ACTIVE',currency:'INR',listingType:'AGENCY',termsKey:'agreed-v1',dailyPrice:500,hourlyPrice:200,agencyName:'Agency'};
const bikes = [
  {...base,id:'bike-a',bikeTitle:'Roadster',includedMileage:'150 km',pickupHours:'07:00 to 20:00',fuelPolicy:'Return full',
    tripQuote:{currency:'INR',pricingUnit:'DAILY',unitPrice:500,billableUnits:1,totalAmount:500}},
  {...base,id:'bike-b',bikeTitle:'Tourer',monthlyPrice:450,
    tripQuote:{currency:'INR',pricingUnit:'MONTHLY',unitPrice:450,billableUnits:1,totalAmount:450}},
];
function RoutedDetail() {
  const location = useLocation();
  return <><output data-testid="detail-location">{JSON.stringify({path:location.pathname,state:location.state})}</output><BikeDetail /></>;
}
function show() {
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/rent/bikes']}><Routes>
    <Route path="/rent/bikes" element={<RentLanding />} /><Route path="/rent/bikes/:id" element={<RoutedDetail />} />
  </Routes></MemoryRouter></QueryClientProvider>);
}
async function search() {
  show();
  fireEvent.change(screen.getByLabelText('Pickup date and time'),{target:{value:fields.pickup}});
  fireEvent.change(screen.getByLabelText('Return date and time'),{target:{value:fields.dropoff}});
  await userEvent.click(screen.getByRole('button',{name:'Search these times'}));
}
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear();
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({json:async()=>({})}));
  useNearbyBikesPageQuery.mockImplementation(params => ({isSuccess:true,data:{data:params.startTime ? bikes:[],pageCount:1,total:params.startTime ? 2:0},refetch:vi.fn()}));
  request.mockResolvedValue({id:'booking-1'});availability.mockResolvedValue(true);
  recheck.mockImplementation(async () => ({data:bikes[0]}));
});

it('compares dated whole-trip costs and policies, and carries exact daily times into booking', async () => {
  await search();
  expect(useNearbyBikesPageQuery.mock.lastCall[0]).toMatchObject({...interval,pricing:'ALL'});
  await userEvent.click(screen.getByRole('button',{name:'Compare Roadster'}));
  await userEvent.click(screen.getByRole('button',{name:'Compare Tourer'}));
  const table = within(screen.getByRole('table',{name:'Selected bikes for this trip'}));
  expect(table.getByText('1 day × ₹500.00')).toBeTruthy();
  expect(table.getByText('1 30-day month × ₹450.00')).toBeTruthy();
  expect(table.getByText('Return full')).toBeTruthy();
  expect(table.getByText('150 km')).toBeTruthy();
  await userEvent.click(screen.getByRole('button',{name:/View bike listing Roadster/}));
  expect(screen.getByTestId('detail-location').textContent).not.toContain('2099');
  expect(screen.getByLabelText('Start time')).toHaveValue('08:45');
  expect(screen.getByLabelText('End time')).toHaveValue('22:20');
  await userEvent.click(screen.getByRole('button',{name:'Book Now'}));
  await userEvent.click(screen.getByRole('button',{name:'Send booking request'}));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  expect(availability.mock.calls[0].slice(0,3)).toEqual(['bike-a',interval.startTime,interval.endTime]);
  expect(request.mock.calls[0][0].bookingData).toMatchObject({...interval,pricingUnit:'DAILY',reviewedTermsKey:'agreed-v1',
    reviewedQuote:{currency:'INR',pricingSelection:'ALL',unitPrice:'500.00',totalAmount:'500.00'}});
});

it('requires fresh review when a different unit becomes cheaper or the terms have changed', async () => {
  await search();
  await userEvent.click(screen.getByRole('button',{name:/View bike listing Tourer/}));
  expect(screen.getByLabelText('Start time')).toHaveValue('08:45');
  expect(screen.getByLabelText('End time')).toHaveValue('22:20');
  await userEvent.click(screen.getByRole('button',{name:'Book Now'}));
  recheck.mockResolvedValueOnce({data:{...bikes[1],dailyPrice:325,termsKey:'v2'}});
  await userEvent.click(screen.getByRole('button',{name:'Send booking request'}));
  expect(await screen.findByRole('alert')).toHaveTextContent(/changed since review/i);
  expect(request).not.toHaveBeenCalled();
});

it('runs a new exact dated search only when a rider chooses the next-day alternative', async () => {
  useNearbyBikesPageQuery.mockReturnValue({data:{data:[],total:0,pageCount:0},isSuccess:true,refetch:vi.fn()});
  await search();
  const next = {pickup:'2099-07-13T08:45',dropoff:'2099-07-13T22:20'};
  expect(useNearbyBikesPageQuery.mock.calls.some(([q])=>q.startTime===tripPeriod(next).startTime)).toBe(false);
  await userEvent.click(screen.getByRole('button',{name:'Search the next day at the same times'}));
  expect(useNearbyBikesPageQuery.mock.lastCall[0]).toMatchObject(tripPeriod(next));
});

it('serializes dated API parameters and declines partial dates or inconsistent quote arithmetic', async () => {
  expect(tripPeriod({...fields,dropoff:''}).error).toMatch(/both pickup and return/);
  expect(checkedTripQuote({...bikes[0].tripQuote,billableUnits:2},interval)).toBeNull();
  expect(currentTripQuote(bikes[1],'ALL',interval.startTime,interval.endTime).pricingUnit).toBe('MONTHLY');
  await RentalListingsAPI.nearby({lat:0,lon:77,...interval,pricing:'ALL',page:1,limit:10,paginate:true});
  const params = new URL(apiFetch.mock.calls[0][0],'https://ridersync.test').searchParams;
  expect(params.get('startTime')).toBe(interval.startTime);expect(params.get('endTime')).toBe(interval.endTime);
});
