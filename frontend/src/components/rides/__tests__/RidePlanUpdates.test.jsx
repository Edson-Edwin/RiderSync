import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RidePlanUpdates, PlanReviewDialog } from '../RidePlanUpdates';
import { RidesAPI } from '../../../api';
import { rideUpdatesApi } from '../../../rideUpdatesApi';

vi.mock('../../../api', () => ({ RidesAPI: { get: vi.fn() } }));
vi.mock('../../../rideUpdatesApi', () => ({ rideUpdatesApi: { list: vi.fn(), ack: vi.fn(), remind: vi.fn(), cancel: vi.fn() } }));
vi.mock('../RideUpdatePush', () => ({ default: () => null }));
const ride = { id: 'ride', title: 'Sunrise loop', status: 'ACTIVE', departure_mode: 'IMMEDIATE', participants: [{ user_id: 'rider', full_name: 'Anita' }] };
const update = { version: 2, kind: 'PLAN_CHANGED', created_at: '2026-11-20T00:00:00Z', changes: [{ field: 'MEETING_POINT', before: 'South gate', after: 'North gate' }], needs_ack: true };
const view = { can_manage: false, updates: [update], recipients: [], has_more: false };
function show(children) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>);
}
beforeEach(() => { vi.resetAllMocks(); rideUpdatesApi.list.mockResolvedValue(view); RidesAPI.get.mockResolvedValue(ride); });
afterEach(cleanup);

it('shows previous and new values without acknowledging on read, then saves explicit acknowledgment', async () => {
  rideUpdatesApi.ack.mockResolvedValue({ ...view, updates: [{ ...update, acknowledged: true, needs_ack: false }] });
  show(<RidePlanUpdates ride={ride} userId="rider" />);
  await screen.findByText('South gate'); expect(screen.getByText('North gate')).toBeVisible();
  expect(rideUpdatesApi.ack).not.toHaveBeenCalled();
  expect(screen.queryByText(/outstanding/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Acknowledge version 2' }));
  await screen.findByText('You acknowledged version 2.');
  expect(rideUpdatesApi.ack).toHaveBeenCalledWith('ride', 2);
});

it('shows manager-only outstanding riders, reuses a reminder key on retry, then respects server cooldown', async () => {
  const manager = { ...view, can_manage: true, recipients: [{ user_id: 'rider', acknowledged_at: null }] };
  rideUpdatesApi.list.mockResolvedValue(manager);
  rideUpdatesApi.remind.mockRejectedValueOnce(Error('Connection interrupted')).mockResolvedValueOnce({ ...manager, next_reminder_at: new Date(Date.now() + 900000).toISOString() });
  show(<RidePlanUpdates ride={ride} userId="leader" canLead />);
  await screen.findByText('Anita');
  fireEvent.click(screen.getByRole('button', { name: 'Remind outstanding riders' }));
  await screen.findByText('Connection interrupted');
  fireEvent.click(screen.getByRole('button', { name: 'Remind outstanding riders' }));
  await screen.findByText(/Reminder recorded/);
  expect(rideUpdatesApi.remind.mock.calls[1]).toEqual(rideUpdatesApi.remind.mock.calls[0]);
  expect(screen.getByRole('button', { name: 'Remind outstanding riders' })).toBeDisabled();
});
it('requires an explicit cancellation reason and displays the resulting cancellation', async () => {
  const manager = { ...view, can_manage: true };
  rideUpdatesApi.list.mockResolvedValue(manager);
  rideUpdatesApi.cancel.mockResolvedValue({ ...manager, updates: [{ ...update, version: 3, kind: 'CANCELLED', changes: [{ field: 'STATUS', before: 'ACTIVE', after: 'Cancelled due to flooding' }] }] });
  show(<RidePlanUpdates ride={ride} userId="leader" canLead />);
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel ride with a reason' }));
  expect(screen.getByRole('button', { name: 'Confirm cancellation' })).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: 'Reason for riders' }), { target: { value: ' Flooding ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
  await screen.findByText('Ride cancelled · Version 3');
  expect(rideUpdatesApi.cancel).toHaveBeenCalledWith('ride', 'Flooding');
});
it('checks the current route and member updates before directions without implicitly acknowledging', async () => {
  RidesAPI.get.mockResolvedValue({ ...ride, start_location_name: 'Revised stop', briefing: { required_gear: 'Rain jacket' } });
  const proceed = vi.fn();
  show(<PlanReviewDialog ride={ride} userId="rider" member onClose={() => {}} onContinue={proceed} />);
  await screen.findByText('Meet at Revised stop');
  await screen.findByText('Rain jacket');
  expect(proceed).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Continue to directions' }));
  await waitFor(() => expect(proceed).toHaveBeenCalledWith(expect.objectContaining({ start_location_name: 'Revised stop' })));
  expect(rideUpdatesApi.ack).not.toHaveBeenCalled();
});
it('withholds member history before joining and prevents joining a cancelled ride', async () => {
  RidesAPI.get.mockResolvedValue({ ...ride, status: 'CANCELLED' });
  show(<PlanReviewDialog ride={ride} userId="prospect" joining onClose={() => {}} onContinue={vi.fn()} />);
  await screen.findByText('The organizer cancelled this ride.');
  expect(screen.getByRole('button', { name: 'Confirm join or request' })).toBeDisabled();
  expect(rideUpdatesApi.list).not.toHaveBeenCalled();
});
