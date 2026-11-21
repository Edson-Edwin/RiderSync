import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import OwnerCalendarView from '../rent/owner/OwnerCalendarView';
import { eventsOnDay, reviewedBlock } from '../rent/owner/availabilityBlocks';
import { apiFetch } from '../../api';

vi.mock('../../api', async importOriginal => ({ ...await importOriginal(), apiFetch: vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('../../rentApi', async importOriginal => ({
  ...await importOriginal(),
  useMyListingsQuery: () => ({ data: fleetRows }),
  useOwnerCalendarQuery: () => ({ data: [] }),
}));

const active = {
  id: 'block-1', kind: 'MAINTENANCE', note: 'Inspect brakes', revision: 2,
  startTime: '2099-12-10T08:00:00Z', endTime: '2099-12-10T12:00:00Z',
};
const empty = { items: [], hasMore: false };
let fleetRows, activeRows, historyRows, mutation, monthRows, historyHasMore, monthHasMore;

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><OwnerCalendarView /></MemoryRouter></QueryClientProvider>);
}
async function selectBike() {
  open();
  await userEvent.selectOptions(screen.getByLabelText('Filter by bike'), 'idle');
  return screen.findByRole('region', { name: 'Manage availability blocks' });
}
const mutations = () => apiFetch.mock.calls.filter(([, options]) => options.method);

beforeEach(() => {
  fleetRows = [{ id: 'idle', bikeTitle: 'Himalayan' }];
  activeRows = [];
  historyRows = [];
  monthRows = [];
  historyHasMore = false;
  monthHasMore = false;
  mutation = () => null;
  apiFetch.mockReset().mockImplementation(async (url, options) => {
    if (options.method) return mutation(url, options);
    if (url.startsWith('/rent/owner/calendar/blocks?')) return url.endsWith('page=0') ? { items: monthRows, hasMore: monthHasMore } : empty;
    if (url.includes('/history?')) return url.endsWith('page=0') ? { items: historyRows, hasMore: historyHasMore } : empty;
    if (url === '/rent/owner/bikes/idle/blocks?page=0') return { items: activeRows, hasMore: false };
    return empty;
  });
});

describe('owner availability blocks', () => {
  it('uses the full fleet and submits manual cleaning only after review', async () => {
    await selectBike();
    await userEvent.click(screen.getByRole('button', { name: 'Add block' }));
    await userEvent.selectOptions(screen.getByLabelText('Reason'), 'TURNAROUND');
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '2099-12-10T08:00' } });
    fireEvent.change(screen.getByLabelText('End'), { target: { value: '2099-12-10T08:30' } });
    fireEvent.change(screen.getByLabelText('Private owner note'), { target: { value: ' Wash after pickup ' } });
    await userEvent.click(screen.getByRole('button', { name: 'Review block' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Cleaning / turnaround')).toBeTruthy();
    expect(mutations()).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save block' }));
    expect(await screen.findByText('Availability block saved.')).toBeTruthy();
    const [[url, options]] = mutations();
    expect(url).toMatch(/^\/rent\/owner\/bikes\/idle\/blocks\/[\w-]{36}$/);
    expect(options.method).toBe('PUT');
    expect(JSON.parse(options.body)).toEqual({
      kind: 'TURNAROUND', note: 'Wash after pickup', expectedRevision: 0,
      startTime: new Date('2099-12-10T08:00').toISOString(), endTime: new Date('2099-12-10T08:30').toISOString(),
    });
  });

  it('preserves offset instants, displays booking conflicts and does not force edits', async () => {
    activeRows = [active];
    mutation = () => { throw Object.assign(new Error('Resolve the overlapping booking first.'), {
      status: 409, code: 'OVERLAP', hasMore: true, conflicts: [{ type: 'BOOKING', id: 'booking-2', status: 'CONFIRMED',
        startTime: active.startTime, endTime: active.endTime }],
    }); };
    await selectBike();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit block' }));
    fireEvent.change(screen.getByLabelText('Private owner note'), { target: { value: 'Replace brake pads' } });
    await userEvent.click(screen.getByRole('button', { name: 'Review block' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Inspect brakes/)).toBeTruthy();
    expect(within(dialog).getByText(/Replace brake pads/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save block' }));
    expect(await screen.findByRole('link', { name: 'Booking booking-2' })).toHaveAttribute('href', '/rental-owner/bookings/booking-2');
    expect(screen.getByText(/additional conflicts/)).toBeTruthy();
    expect(JSON.parse(mutations()[0][1].body)).toEqual({ kind: active.kind, note: 'Replace brake pads',
      startTime: active.startTime, endTime: active.endTime, expectedRevision: 2 });
    expect(mutations()).toHaveLength(1);
  });

  it('requires a fresh review after stale removal and keeps history available', async () => {
    activeRows = [active];
    historyRows = [{ ...active, action: 'UPDATED', changedAt: active.startTime }];
    mutation = () => { activeRows = [{ ...active, revision: 3 }];
      throw Object.assign(new Error('stale'), { status: 409, code: 'STALE_REVISION' }); };
    await selectBike();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove block' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(mutations()).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Remove block' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm removal' }));
    expect(await screen.findByText(/open the latest version/i)).toBeTruthy();
    expect(mutations()[0][0]).toBe('/rent/owner/bikes/idle/blocks/block-1?expectedRevision=2');
    expect(mutations()[0][1].method).toBe('DELETE');
    await userEvent.click(screen.getByRole('button', { name: 'View block history' }));
    expect(await screen.findByText(/Updated · .*Revision 2/)).toBeTruthy();
  });

  it('opens a monthly block directly from the all-bikes calendar', async () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 8, 12);
    monthRows = [{ ...active, listingId: 'idle', bikeTitle: 'Himalayan',
      startTime: start.toISOString(), endTime: new Date(start.getTime() + 60000).toISOString() }];
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Maintenance block for Himalayan' }));
    expect(await screen.findByRole('heading', { name: 'Edit availability block' })).toBeTruthy();
    expect(screen.getByLabelText('Private owner note')).toHaveValue('Inspect brakes');
    await waitFor(() => expect(screen.getByLabelText('Filter by bike')).toHaveValue('idle'));
  });

  it('keeps unrelated legacy listings with unknown motorcycle IDs separate', async () => {
    const motorcycleId = '00000000-0000-0000-0000-000000000000';
    fleetRows = [{ id: 'idle', bikeTitle: 'Himalayan', motorcycleId }, { id: 'other', bikeTitle: 'Other bike', motorcycleId }];
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), 8, 12);
    monthRows = [{ ...active, listingId: 'other', bikeTitle: 'Other bike',
      startTime: start.toISOString(), endTime: new Date(start.getTime() + 60000).toISOString() }];
    open();
    expect(await screen.findByRole('button', { name: 'Edit Maintenance block for Other bike' })).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText('Filter by bike'), 'idle');
    expect(screen.queryByRole('button', { name: 'Edit Maintenance block for Other bike' })).toBeNull();
  });

  it('discloses partial calendars and supports paging through history', async () => {
    monthHasMore = true;
    historyHasMore = true;
    await selectBike();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more calendar blocks' }));
    await waitFor(() => expect(apiFetch.mock.calls.some(([path]) =>
      path.startsWith('/rent/owner/calendar/blocks?') && path.endsWith('page=1'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'View block history' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(apiFetch.mock.calls.some(([path]) => path.endsWith('/blocks/history?page=1'))).toBe(true));
    expect(screen.getByText('Page 2')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByText('Page 1')).toBeTruthy();
  });

  it('respects exclusive midnight endpoints and validates owner block input', () => {
    const day = new Date(2099, 2, 7);
    const tomorrow = new Date(2099, 2, 8);
    const event = { startTime: day.toISOString(), endTime: tomorrow.toISOString() };
    expect(eventsOnDay(day, [event])).toEqual([event]);
    expect(eventsOnDay(tomorrow, [event])).toEqual([]);
    const form = { kind: 'EXTERNAL_RESERVATION', note: 'Walk-in', startTime: '2099-03-07T09:00', endTime: '2099-03-07T10:00' };
    expect(() => reviewedBlock({ ...form, endTime: form.startTime })).toThrow('after the start');
    expect(() => reviewedBlock({ ...form, note: 'wash\nchain' })).toThrow('one line');
    expect(() => reviewedBlock({ ...form, note: ' ' })).toThrow('private note');
    expect(() => reviewedBlock(form, null, new Date(2100, 0).getTime())).toThrow('future');
  });
});
