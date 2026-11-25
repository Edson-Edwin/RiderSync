import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import RideRollCallPanel from '../RideRollCallPanel';
import { RidesAPI } from '../../../api';
import { accountedState, sharedLocationAgeLabel } from '../../../lib/rollCall';

vi.mock('../../../api', () => ({ RidesAPI: { rollCall: vi.fn(), recordRollCall: vi.fn() } }));
const ride = { id: 'monsoon', status: 'ACTIVE', creator_id: 'owner', participants: [
  { user_id: 'owner', full_name: 'Anu', status: 'ACCEPTED' }, { user_id: 'friend', full_name: 'Neha', status: 'ACCEPTED', role: 'RIDER' },
  { user_id: 'tail', full_name: 'Avi', status: 'ACCEPTED', role: 'SWEEP' },
] };
const member = (id, fields = {}) => ({ user_id: id, membership_active: true, rsvp: 'GOING', departure_confirmed: true, finished: false, left_early: false, ...fields });
let snapshot;
beforeEach(() => {
  vi.resetAllMocks();
  snapshot = { enabled: true, can_manage: true, phase: 'CHECKPOINT', revision: 7, checkpoint_name: 'Fuel stop', history: [],
    members: [member('owner', { checkpoint_confirmed: true }), member('friend', { membership_active: false }), member('tail', { left_early: true })] };
  RidesAPI.rollCall.mockImplementation(async () => snapshot);
});
function Panel({ id }) {
  const query = useQuery({ queryKey: ['rides', 'roll-call', id, ride.id], queryFn: () => RidesAPI.rollCall(ride.id) });
  return <RideRollCallPanel ride={ride} userId={id} query={query} />;
}
async function mount(id = 'owner') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Panel id={id} /></QueryClientProvider>);
  await screen.findByRole('heading', { name: /roll call/i, level: 4 });
  return client;
}
it('keeps a removed rider with no signal unconfirmed and records a direct check with a required note', async () => {
  await mount();
  expect(screen.getByText('3 riders · 1 awaiting confirmation · 1 left early · 0 finished')).toBeVisible();
  expect(screen.getByText('No longer in the ride group')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Open checkpoint' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm for Neha' }));
  const dialog = screen.getByRole('dialog', { name: 'Confirm attendance' });
  const submit = within(dialog).getByRole('button', { name: 'Confirm attendance' });
  fireEvent.change(within(dialog).getByLabelText('Confirmation note'), { target: { value: '   ' } });
  expect(submit).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText('Confirmation note'), { target: { value: 'Spoke at the pump' } });
  RidesAPI.recordRollCall.mockImplementation(async () => ({ ...snapshot, revision: 8, members: snapshot.members.map(m => m.user_id === 'friend' ? { ...m, checkpoint_confirmed: true } : m),
    history: [{ id: 8, actor_id: 'owner', user_id: 'friend', phase: 'CHECKPOINT', checkpoint_name: 'Fuel stop', action: 'CONFIRM', note: 'Spoke at the pump' }] }));
  fireEvent.click(submit);
  await waitFor(() => expect(RidesAPI.recordRollCall).toHaveBeenCalledWith(ride.id, { action: 'CONFIRM', revision: 7, user_id: 'friend', note: 'Spoke at the pump' }));
  expect(await screen.findByText('3 riders · 0 awaiting confirmation · 1 left early · 0 finished')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Roll-call history' }));
  expect(await screen.findByText('Spoke at the pump')).toBeVisible();
});
it('lets ordinary riders check in with one tap and waits for acknowledgement', async () => {
  snapshot = { ...snapshot, can_manage: false, members: [member('friend', { checkpoint_confirmed: false })] };
  let respond;
  RidesAPI.recordRollCall.mockImplementation(() => new Promise(resolve => { respond = resolve; }));
  await mount('friend');
  expect(screen.queryByRole('heading', { name: 'Group attendance' })).toBeNull();
  const button = screen.getByRole('button', { name: 'Check in at this stop' });
  fireEvent.click(button); fireEvent.click(button);
  expect(button).toBeDisabled();
  expect(screen.getByText('Awaiting confirmation')).toBeVisible();
  expect(RidesAPI.recordRollCall).toHaveBeenCalledExactlyOnceWith(ride.id, { action: 'CONFIRM', revision: 7 });
  respond({ ...snapshot, revision: 8, members: [member('friend', { checkpoint_confirmed: true })] });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Check in at this stop' })).toBeNull());
});
it('refreshes a conflicting checkpoint without retrying a stale confirmation', async () => {
  snapshot = { ...snapshot, can_manage: false, members: [member('friend')] };
  RidesAPI.recordRollCall.mockImplementation(async () => {
    snapshot = { ...snapshot, phase: 'FINISH', revision: 8 };
    throw Object.assign(new Error('Roll call changed. Review before retrying.'), { status: 409 });
  });
  await mount('friend');
  fireEvent.click(screen.getByRole('button', { name: 'Check in at this stop' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Review before retrying');
  expect(await screen.findByRole('button', { name: 'Check out at the finish' })).toBeEnabled();
  expect(RidesAPI.recordRollCall).toHaveBeenCalledTimes(1);
});
it('does not infer attendance from an RSVP or a recent signal', () => {
  const late = member('late', { rsvp: 'LATE', departure_confirmed: false, last_seen_at: new Date().toISOString() });
  expect(accountedState(late, 'DEPARTURE')).toBe('Joining late');
  expect(accountedState(late, 'CHECKPOINT')).toBe('Awaiting confirmation');
  expect(accountedState(late, 'FINISH')).toBe('Awaiting confirmation');
  expect(sharedLocationAgeLabel(undefined, Date.now())).toBe('No shared location available');
  expect(sharedLocationAgeLabel('2026-10-01T10:10:00Z', Date.parse('2026-10-01T10:00:00Z'))).toBe('Location update time unavailable');
  expect(sharedLocationAgeLabel('2026-10-01T10:00:00Z', Date.parse('2026-10-01T10:17:00Z'))).toBe('Last shared location 17 minutes ago');
});

it('preserves an organizer’s direct report when another rider checks in at the same stop', async () => {
  const client = await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm for Neha' }));
  const dialog = screen.getByRole('dialog', { name: 'Confirm attendance' });
  fireEvent.change(within(dialog).getByLabelText('Confirmation note'), { target: { value: 'Here at the pump' } });
  snapshot = { ...snapshot, revision: 8, members: [...snapshot.members, member('arrived', { checkpoint_confirmed: true })] };
  await client.invalidateQueries({ queryKey: ['rides', 'roll-call'] });
  await screen.findByText('4 riders · 1 awaiting confirmation · 1 left early · 0 finished');
  RidesAPI.recordRollCall.mockResolvedValue({ ...snapshot, revision: 9 });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm attendance' }));
  await waitFor(() => expect(RidesAPI.recordRollCall).toHaveBeenCalledWith(ride.id, { action: 'CONFIRM', revision: 7, user_id: 'friend', note: 'Here at the pump' }));
});

it('discards a confirmation opened at an earlier checkpoint', async () => {
  const client = await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm for Neha' }));
  const dialog = screen.getByRole('dialog', { name: 'Confirm attendance' });
  fireEvent.change(within(dialog).getByLabelText('Confirmation note'), { target: { value: 'Was there at fuel stop' } });
  snapshot = { ...snapshot, revision: 9, phase: 'FINISH' };
  await client.invalidateQueries({ queryKey: ['rides', 'roll-call'] });
  await screen.findByText('Finish roll call');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm attendance' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Roll call changed');
  expect(RidesAPI.recordRollCall).not.toHaveBeenCalled();
});
