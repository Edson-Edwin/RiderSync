import React from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {eventAmount,recordedMoney,reviewedRentalQuote} from '../../lib/bookingMoney';
import {sameBooking} from '../../lib/rentalBookingAttempt';
import MyTickets from '../events/MyTickets';
import {apiFetch} from '../../api';

vi.mock('../../api',()=>({apiFetch:vi.fn()}));
afterEach(cleanup);
it('prices started rental units in integer paise and distinguishes historical amounts without currency',()=>{
  const quote=reviewedRentalQuote('200.09','HOURLY','2030-01-01T00:00:00Z','2030-01-01T02:00:01Z');
  expect(quote).toEqual({currency:'INR',unitPrice:'200.09',totalAmount:'600.27'});
  expect(reviewedRentalQuote('99999999.99','DAILY','2030-01-01','2030-01-02').totalAmount).toBe('99999999.99');
  expect(reviewedRentalQuote('100000000.00','DAILY','2030-01-01','2030-01-02')).toBeNull();
  expect(reviewedRentalQuote('50000000.00','DAILY','2030-01-01','2030-01-03')).toBeNull();
  expect(recordedMoney('10000.09','INR')).toBe('₹10,000.09');
  expect(eventAmount(null,null,49.99)).toBe('49.99 (currency unrecorded)');
  expect(eventAmount(4909,'INR',49.09)).toBe('₹49.09');
  expect(reviewedRentalQuote('1.005','DAILY','2030-01-01','2030-01-03')).toBeNull();
  const attempt={listingId:'bike',pricingUnit:'HOURLY',startTime:'a',endTime:'b',renterName:'R',reviewedQuote:quote};
  expect(sameBooking(attempt,{...attempt,reviewedQuote:{...quote,totalAmount:'601.01'}})).toBe(false);
  expect(sameBooking(attempt,{...attempt})).toBe(true);
});
it('presents historical tickets without issuing entry credentials or labeling a payment receipt',async()=>{
  apiFetch.mockResolvedValue([{id:'one',event_id:'event',status:'PAID',price_paid:10,qr_code_hash:'unverified',purchase_date:'2026-10-25T08:30:00Z'}]);
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const view=render(<QueryClientProvider client={client}><MemoryRouter><MyTickets userId="rider"/></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText('Recorded amount 10 (currency unrecorded)')).toBeVisible();
  expect(screen.getByText(/recorded ticket status.*PAID/i)).toBeVisible();
  expect(view.container.querySelector('svg')).toBeNull();
  expect(screen.queryByText('Scan for entry')).toBeNull();
});
