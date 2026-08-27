import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rentalPeriodError } from '../../lib/rentalBookingTime';
import BikeDetail from '../rent/BikeDetail';
import OwnerBookingsView from '../rent/owner/OwnerBookingsView';

const { create, update } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));
const pickup = '2027-01-20T00:05:00+05:30';
const end = '2027-01-20T01:05:00+05:30';
const listing = { id: 'bike', make: 'Royal Enfield', model: 'Classic', year: 2024,
  latitude: 13, longitude: 77, hourlyPrice: 100, status: 'ACTIVE' };

vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'rider' } }) }));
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

function reviewHourlyRental() {
  vi.setSystemTime(new Date(2027, 0, 20, 9, 44));
  render(<MemoryRouter><BikeDetail /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: /^Rental dates:/ }));
  const calendar = screen.getByRole('dialog');
  const day = calendar.querySelector('[data-current] [data-date="2027-01-20"]');
  fireEvent.click(day);
  fireEvent.click(day);
  fireEvent.click(within(calendar).getByRole('button', { name: 'Apply', exact: true }));
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '11:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Book Now' }));
  expect(screen.getByText('Booking Invoice')).toBeVisible();
}

it('disables confirmation as a reviewed slot ages and keeps the selected dates and times editable', () => {
  reviewHourlyRental();
  act(() => { vi.advanceTimersByTime(60000); });
  expect(screen.getByRole('button', { name: 'Confirm & Pay' })).toBeEnabled();
  act(() => { vi.advanceTimersByTime(1); });
  expect(screen.getByRole('button', { name: 'Confirm & Pay' })).toBeDisabled();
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
  fireEvent.click(screen.getByRole('button', { name: 'Confirm & Pay' }));
  expect(create).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('15 minutes');
  expect(screen.getByRole('button', { name: 'Book Now' })).toBeDisabled();
});

it('shows a server-side timing rejection inline and lets the rider correct their original slot', async () => {
  reviewHourlyRental();
  create.mockRejectedValueOnce(new Error('Choose a pickup at least 15 minutes from now.'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm & Pay' })); });
  expect(create).toHaveBeenCalledWith({
    listingId: 'bike', pricingUnit: 'HOURLY',
    startTime: new Date(2027, 0, 20, 10, 0).toISOString(),
    endTime: new Date(2027, 0, 20, 11, 0).toISOString(),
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
