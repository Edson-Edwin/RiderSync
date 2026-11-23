import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rentalPeriodError } from '../../lib/rentalBookingTime';
import { sameBooking } from '../../lib/rentalBookingAttempt';
import { RentalListingsAPI } from '../../rentApi';
import BikeDetail from '../rent/BikeDetail';
import OwnerBookingsView from '../rent/owner/OwnerBookingsView';

const { create, update, auth } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), auth: { user: { id: 'rider' }, setShowAuthModal: vi.fn() } }));
const pickup = '2027-01-20T00:05:00+05:30';
const end = '2027-01-20T01:05:00+05:30';
const listing = { id: 'bike', make: 'Royal Enfield', model: 'Classic', year: 2024,
  latitude: 13, longitude: 77, hourlyPrice: 100, status: 'ACTIVE' };

vi.mock('../../context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../../rentApi', async importOriginal => ({
  ...await importOriginal(),
  useBikeDetailQuery: () => ({ data: listing }),
  useCreateBookingMutation: () => ({ mutateAsync: create, reset: vi.fn() }),
  useOwnerBookingsQuery: () => ({ data: [{ id: 'booking', renterUserId: 'rider', startTime: pickup, endTime: end, status: 'PENDING' }] }),
  useUpdateBookingStatusMutation: () => ({ mutateAsync: update }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  delete listing.pickupSchedule;
  sessionStorage.clear();
  auth.user = { id: 'rider', full_name: 'Meera Nair' };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({}) }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('accepts exactly 15 minutes across midnight in India and requires a strictly later return', () => {
  const now = Date.parse('2027-01-19T23:50:00+05:30');
  expect(rentalPeriodError(pickup, end, now)).toBe('');
  expect(rentalPeriodError(pickup, end, now + 1)).toMatch(/15 minutes/);
  expect(rentalPeriodError(pickup, pickup, now)).toMatch(/return time after pickup/);
  expect(rentalPeriodError(pickup, new Date(Date.parse(pickup) - 1).toISOString(), now)).toMatch(/return time after pickup/);
});

function selectHourlyRental() {
  vi.setSystemTime(new Date(2027, 0, 20, 9, 44));
  const view = render(<MemoryRouter><BikeDetail /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: /^Rental dates:/ }));
  const calendar = screen.getByRole('dialog');
  const day = calendar.querySelector('[data-current] [data-date="2027-01-20"]');
  fireEvent.click(day);
  fireEvent.click(day);
  fireEvent.click(within(calendar).getByRole('button', { name: 'Apply', exact: true }));
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:00' } });
  return view;
}

function reviewHourlyRental() {
  const view = selectHourlyRental();
  fireEvent.click(screen.getByRole('button', { name: 'Book Now' }));
  expect(screen.getByText('Review booking request')).toBeVisible();
  expect(screen.getByText(/No payment is collected by submitting this request/)).toBeVisible();
  expect(screen.getByText(/Wait for a confirmed booking before travelling/)).toBeVisible();
  expect(screen.getByText(/While the request is pending, you can cancel it in My Rentals/)).toBeVisible();
  return view;
}

it('disables confirmation as a reviewed slot ages and keeps the selected dates and times editable', () => {
  reviewHourlyRental();
  act(() => { vi.advanceTimersByTime(60000); });
  expect(screen.getByRole('button', { name: 'Send booking request' })).toBeEnabled();
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: 'Send booking request' })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('15 minutes');
  fireEvent.click(screen.getByRole('button', { name: 'Back', exact: true }));
  expect(screen.getByLabelText('Start time')).toHaveValue('10:00');
  expect(screen.getByLabelText('End time')).toHaveValue('11:00');
  expect(document.querySelector('[name=rental_start_date]')).toHaveValue('2027-01-20');
  expect(document.querySelector('[name=rental_end_date]')).toHaveValue('2027-01-20');
  expect(screen.getByRole('button', { name: 'Book Now' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '10:05' } });
  expect(screen.getByRole('button', { name: 'Book Now' })).toBeEnabled();
});

it('checks the actual clock at final submit when the browser has suspended timers', () => {
  reviewHourlyRental();
  vi.setSystemTime(new Date(2027, 0, 20, 9, 46));
  fireEvent.click(screen.getByRole('button', { name: 'Send booking request' }));
  expect(create).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('15 minutes');
  expect(screen.getByRole('button', { name: 'Book Now' })).toBeDisabled();
});

it('shows a server-side timing rejection inline and lets the rider correct their original slot', async () => {
  reviewHourlyRental();
  create.mockRejectedValueOnce(Object.assign(new Error('Choose a pickup at least 15 minutes from now.'), { status: 400, field: 'startTime' }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send booking request' })); });
  expect(create).toHaveBeenCalledWith({
    idempotencyKey: expect.any(String),
    signal: expect.any(AbortSignal),
    bookingData: {
      listingId: 'bike', pricingUnit: 'HOURLY', renterName: 'Meera Nair',
      reviewedQuote:{currency:'INR',unitPrice:'100.00',totalAmount:'100.00'},
      startTime: new Date(2027, 0, 20, 10, 0).toISOString(),
      endTime: new Date(2027, 0, 20, 11, 0).toISOString(),
    },
  });
  expect(screen.getByRole('alert')).toHaveTextContent('15 minutes');
  expect(screen.getByLabelText('Start time')).toHaveValue('10:00');
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '10:20' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Book Now' })).toBeEnabled();
});

it('allows owner confirmation until pickup and keeps decline available when the pending request expires', () => {
  vi.setSystemTime(Date.parse(pickup) - 1);
  render(<MemoryRouter><OwnerBookingsView /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Booking' }));
  expect(update).toHaveBeenCalledWith({ bookingId: 'booking', status: 'CONFIRMED' });
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: 'Pickup time has passed' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
  expect(update).toHaveBeenCalledWith({ bookingId: 'booking', status: 'CANCELLED' });
});

it('rechecks owner approval at click time when the clock has advanced before the timer fires', () => {
  vi.setSystemTime(Date.parse(pickup) - 1);
  render(<MemoryRouter><OwnerBookingsView /></MemoryRouter>);
  vi.setSystemTime(Date.parse(pickup));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Booking' }));
  expect(update).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Pickup time has passed' })).toBeDisabled();
});

async function clickSubmission(name) {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
}

it('requires a pickup name and includes the edited name on the booking', async () => {
  auth.user = { id: 'rider' };
  reviewHourlyRental();
  const name = screen.getByLabelText('Name for pickup');
  expect(name).toHaveValue('');
  const confirm = screen.getByRole('button', { name: 'Send booking request' });
  fireEvent.change(name, { target: { value: '  ' } });
  expect(confirm).toBeDisabled();
  fireEvent.change(name, { target: { value: '  Anu Jose  ' } });
  expect(confirm).toBeEnabled();
  create.mockResolvedValueOnce({ id: 'booking-new', status: 'PENDING' });
  await clickSubmission('Send booking request');
  expect(create.mock.calls[0][0].bookingData.renterName).toBe('Anu Jose');
  expect(screen.getByRole('link', { name: 'View booking details' })).toHaveAttribute('href', '/rent/bookings/booking-new');
});

it('restores an uncertain submission only for its rider and replays it after pickup', async () => {
  const firstView = reviewHourlyRental();
  create.mockRejectedValueOnce(new TypeError('Network error'));
  await clickSubmission('Send booking request');
  const original = create.mock.calls[0][0];
  expect(screen.getByText('Booking confirmation unavailable')).toBeVisible();
  firstView.unmount();

  vi.setSystemTime(new Date(2027, 0, 20, 10, 10));
  auth.user = { id: 'another-rider' };
  const secondView = render(<MemoryRouter><BikeDetail /></MemoryRouter>);
  expect(screen.queryByText('Booking confirmation unavailable')).toBeNull();
  expect(screen.getByRole('button', { name: 'Book Now' })).toBeDisabled();
  auth.user = { id: 'rider', full_name: 'Meera Nair' };
  secondView.rerender(<MemoryRouter><BikeDetail /></MemoryRouter>);
  create.mockResolvedValueOnce({ id: 'original-booking', status: 'CONFIRMED', pricingUnit: 'HOURLY' });
  await clickSubmission('Retry original request');
  expect(create.mock.calls[1][0]).toMatchObject({ idempotencyKey: original.idempotencyKey, bookingData: original.bookingData });
  expect(screen.getByText('CONFIRMED')).toBeVisible();

  secondView.unmount();
  render(<MemoryRouter><BikeDetail /></MemoryRouter>);
  expect(screen.queryByText('Booking confirmation unavailable')).toBeNull();
});

it('uses a fresh key after a rider corrects the return time following a lost response', async () => {
  reviewHourlyRental();
  create.mockRejectedValueOnce(Object.assign(new Error('Gateway timeout'), { status: 504 }));
  await clickSubmission('Send booking request');
  await clickSubmission('Edit booking details');
  expect(screen.getByLabelText('End time')).toHaveValue('11:00');
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '12:30' } });
  await clickSubmission('Book Now');
  create.mockRejectedValueOnce(Object.assign(new Error('Conflict'), { status: 409, field: 'idempotencyKey' }));
  await clickSubmission('Send booking request');
  const [first, second] = create.mock.calls.map(([attempt]) => attempt);
  expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  expect(second.bookingData).toEqual({ ...first.bookingData, reviewedQuote:{...first.bookingData.reviewedQuote,totalAmount:'300.00'}, endTime: new Date(2027, 0, 20, 12, 30).toISOString() });
  expect(screen.getByRole('alert')).toHaveTextContent('already used for different booking details');
});

it('stops in-flight retries when the signed-in rider changes', async () => {
  const view = reviewHourlyRental();
  let rejectRequest;
  create.mockImplementationOnce(() => new Promise((_, reject) => { rejectRequest = reject; }));
  await clickSubmission('Send booking request');
  const { signal } = create.mock.calls[0][0];
  expect(signal.aborted).toBe(false);
  auth.user = { id: 'another-rider' };
  view.rerender(<MemoryRouter><BikeDetail /></MemoryRouter>);
  expect(signal.aborted).toBe(true);
  await act(async () => { rejectRequest(new DOMException('Aborted', 'AbortError')); });
  expect(screen.queryByText('Booking confirmation unavailable')).toBeNull();
  auth.user = { id: 'rider', full_name: 'Meera Nair' };
  view.rerender(<MemoryRouter><BikeDetail /></MemoryRouter>);
  expect(screen.getByText('Booking confirmation unavailable')).toBeVisible();
});

it('treats any change to the bike, pickup, return or rate as a new booking intent', () => {
  const original = { listingId: 'bike', startTime: '2030-01-01T10:00:00.000Z',
    endTime: '2030-01-02T10:00:00.000Z', pricingUnit: 'DAILY' };
  expect(sameBooking(original, { ...original })).toBe(true);
  for (const change of [{ listingId: 'second-bike' }, { startTime: '2030-01-01T11:00:00.000Z' },
    { endTime: '2030-01-02T11:00:00.000Z' }, { pricingUnit: 'HOURLY' }, { renterName: 'Meera' }]) {
    expect(sameBooking(original, { ...original, ...change })).toBe(false);
  }
});

it('requires a new review after a price conflict and sends the new exact quote with a new key', async()=>{
  reviewHourlyRental();
  const before=listing.hourlyPrice;
  try {
    create.mockImplementationOnce(async()=>{
      listing.hourlyPrice=120.09;
      throw Object.assign(new Error('Price changed'),{status:409,field:'reviewedQuote'});
    });
    await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Send booking request'})));
    expect(screen.getByRole('alert')).toHaveTextContent('The rental price changed.');
    expect(screen.queryByRole('button',{name:'Send booking request'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Book Now'}));
    expect(screen.getAllByText('₹120.09').length).toBeGreaterThan(0);
    create.mockResolvedValueOnce({id:'accepted',status:'PENDING',pricingUnit:'HOURLY',totalAmount:120.09,currency:'INR'});
    await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Send booking request'})));
    const [first,next]=create.mock.calls.map(([attempt])=>attempt);
    expect(first.bookingData.reviewedQuote.totalAmount).toBe('100.00');
    expect(next.bookingData.reviewedQuote).toEqual({currency:'INR',unitPrice:'120.09',totalAmount:'120.09'});
    expect(next.idempotencyKey).not.toBe(first.idempotencyKey);
  } finally {listing.hourlyPrice=before;}
});


it('checks only the selected interval, ignores stale replies, and distinguishes a conflict from a failed check', async () => {
  let resolveFirst;
  const first = new Promise(resolve => { resolveFirst = resolve; });
  const check = vi.spyOn(RentalListingsAPI, 'availability')
    .mockReturnValueOnce(first).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true);
  try {
    selectHourlyRental();
    expect(check).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name:'Check availability' }));
    const [bike, from, to, signal] = check.mock.calls[0];
    expect(bike).toBe(listing.id);
    expect(from).toBe(new Date(2027,0,20,10).toISOString());
    expect(to).toBe(new Date(2027,0,20,11).toISOString());
    fireEvent.change(screen.getByLabelText('End time'), { target:{value:'12:00'} });
    expect(signal.aborted).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name:'Check availability' })); });
    expect(screen.getByText(/^Unavailable for these times/)).toBeVisible();
    expect(screen.getByRole('button',{name:'Book Now'})).toBeDisabled();
    await act(async () => { resolveFirst(true); });
    expect(screen.getByText(/^Unavailable for these times/)).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name:'Recheck availability' })); });
    expect(screen.getByText(/^Could not check availability/)).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name:'Recheck availability' })); });
    expect(screen.getByText(/^Available for these times at the last check/)).toBeVisible();
    expect(screen.getByRole('button',{name:'Book Now'})).toBeEnabled();
    expect(create).not.toHaveBeenCalled();
  } finally { check.mockRestore(); }
});


it('requires both appointments to fit the motorcycle schedule and submits the venue-local instants', async () => {
  listing.pickupSchedule = { timeZone: 'Asia/Kolkata', windows: [
    { day: 'WEDNESDAY', open: '09:00', close: '11:00' },
  ] };
  selectHourlyRental();
  vi.setSystemTime(new Date('2027-01-20T03:00:00Z'));
  expect(screen.getByRole('region', { name: 'Motorcycle pickup and return hours' })).toHaveTextContent('Asia/Kolkata');
  expect(screen.getByRole('button', { name: 'Book Now' })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent(/choose a return time within this motorcycle/i);
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '10:45' } });
  fireEvent.click(screen.getByRole('button', { name: 'Book Now' }));
  expect(screen.getAllByText(/Asia\/Kolkata/)).toHaveLength(2);
  create.mockResolvedValueOnce({ status: 'PENDING', paymentStatus: 'UNPAID' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send booking request' })));
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ bookingData: expect.objectContaining({
    startTime: '2027-01-20T04:30:00.000Z', endTime: '2027-01-20T05:15:00.000Z',
  }) }));
});
