import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '../../../../api';
import OwnerPickupSchedule from '../OwnerPickupSchedule';
import { reviewedPickupSchedule } from '../pickupSchedule';

vi.mock('../../../../api', () => ({ apiFetch: vi.fn() }));

const monday = { day: 'MONDAY', open: '09:00', close: '18:00' };
const timezone = 'Asia/Kolkata';
const state = (revision, windows = [monday]) => ({ revision, schedule: { timeZone: timezone, windows } });

function renderEditor(id = 'vehicle/one') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><OwnerPickupSchedule listingId={id} /></QueryClientProvider>);
}

beforeEach(() => vi.resetAllMocks());

it('loads only the selected motorcycle, offers no invented hours, and saves its explicit reviewed window', async () => {
  apiFetch.mockResolvedValueOnce({ schedule: null, revision: 0 }).mockResolvedValueOnce(state(1));
  renderEditor();
  expect(apiFetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Manage pickup and return hours' }));
  await screen.findByText('Weekly pickup and return hours have not been set.');
  expect(apiFetch.mock.calls[0][0]).toBe('/rent/owner/bikes/vehicle%2Fone/pickup-schedule');
  fireEvent.click(screen.getByRole('button', { name: 'Set weekly hours' }));
  expect(screen.getByRole('textbox', { name: 'Time zone' })).toHaveValue(timezone);
  expect(screen.queryByRole('textbox', { name: 'Opening time for window 1' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add weekly window' }));
  expect(screen.getByRole('textbox', { name: 'Opening time for window 1' })).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'Save pickup and return hours' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose a weekday');
  expect(apiFetch).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByRole('combobox', { name: 'Day for window 1' }), { target: { value: monday.day } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Opening time for window 1' }), { target: { value: monday.open } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Closing time for window 1' }), { target: { value: monday.close } });
  fireEvent.click(screen.getByRole('button', { name: 'Save pickup and return hours' }));
  expect(await screen.findByText('Pickup and return hours saved.')).toBeVisible();
  expect(apiFetch).toHaveBeenLastCalledWith('/rent/owner/bikes/vehicle%2Fone/pickup-schedule', {
    method: 'PUT', body: JSON.stringify({ schedule: state(1).schedule, expectedRevision: 0 }),
  }, 0);
});

it('does not discard stale edits or clear another revision silently', async () => {
  const latest = state(5, [{ ...monday, open: '10:00' }]);
  apiFetch.mockResolvedValueOnce(state(4))
    .mockRejectedValueOnce(Object.assign(new Error('Conflict'), { status: 409 }))
    .mockResolvedValueOnce(latest)
    .mockResolvedValueOnce({ revision: 6, schedule: null });
  renderEditor('vehicle-two');
  fireEvent.click(screen.getByRole('button', { name: 'Manage pickup and return hours' }));
  const opening = await screen.findByRole('textbox', { name: 'Opening time for window 1' });
  fireEvent.change(opening, { target: { value: '08:00' } });
  const save = screen.getByRole('button', { name: 'Save pickup and return hours' });
  fireEvent.click(save);
  await screen.findByText('The saved hours have changed since you began editing.');
  expect(opening).toHaveValue('08:00');
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Use latest saved hours' }));
  expect(screen.getByRole('textbox', { name: 'Opening time for window 1' })).toHaveValue('10:00');

  fireEvent.click(screen.getByRole('button', { name: 'Clear weekly hours' }));
  expect(apiFetch).toHaveBeenCalledTimes(3);
  fireEvent.click(save);
  await waitFor(() => expect(screen.getByText('Weekly pickup and return hours cleared.')).toBeVisible());
  expect(apiFetch).toHaveBeenLastCalledWith('/rent/owner/bikes/vehicle-two/pickup-schedule', {
    method: 'PUT', body: JSON.stringify({ schedule: null, expectedRevision: 5 }),
  }, 0);
});

it('accepts adjacent midnight windows and rejects overlaps, invalid zones and reverse times', () => {
  const form = windows => ({ timeZone: timezone, windows });
  const adjacent = [{ ...monday, open: '00:00', close: '09:00' }, monday, { ...monday, open: '18:00', close: '24:00' }];
  expect(reviewedPickupSchedule(form(adjacent))).toEqual(form(adjacent));
  expect(() => reviewedPickupSchedule(form([monday, { ...monday, open: '17:59' }]))).toThrow(/overlap/);
  expect(() => reviewedPickupSchedule(form([{ ...monday, open: '22:00', close: '02:00' }]))).toThrow(/same day/);
  expect(() => reviewedPickupSchedule({ ...form([monday]), timeZone: '+05:30' })).toThrow(/time zone/);
  expect(() => reviewedPickupSchedule({ ...form([monday]), timeZone: 'Asia/DoesNotExist' })).toThrow(/time zone/);
  expect(() => reviewedPickupSchedule(form(['09:00', '10:00', '11:00', '12:00', '13:00'].map(open => ({ ...monday, open }))))).toThrow(/four windows/);
});
