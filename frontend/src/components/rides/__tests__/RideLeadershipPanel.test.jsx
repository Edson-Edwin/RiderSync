import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { useRideLeadership } from '../../../hooks/useRideLeadership';
import { applyLeadership } from '../../../lib/rideRoles';
import RideLeadershipPanel from '../RideLeadershipPanel';
import { RidesAPI } from '../../../api';

vi.mock('../../../api', () => ({ RidesAPI: {
  leadership: vi.fn(), offerRole: vi.fn(), respondToRole: vi.fn(), revokeRole: vi.fn(), removeParticipant: vi.fn(), start: vi.fn(), end: vi.fn(),
} }));
const members = [
  { user_id: 'owner', status: 'ACCEPTED', full_name: 'Anu', role: 'LEADER' },
  { user_id: 'helper', status: 'ACCEPTED', full_name: 'Kiran', role: 'CO_LEADER' },
  { user_id: 'tail', status: 'ACCEPTED', full_name: 'Ravi', role: 'SWEEP' },
  { user_id: 'guest', status: 'INVITED', full_name: 'Leela' },
];
const ride = { id: 'weekend', creator_id: 'owner', participants: members, status: 'ACTIVE' };
const base = { owner_id: 'owner', revision: 4, offers: [], history: [] };
let snapshot;
beforeEach(() => {
  vi.resetAllMocks();
  snapshot = { ...base };
  RidesAPI.leadership.mockImplementation(async () => snapshot);
});
function LivePanel({ currentRide, userId }) {
  const leadership = useRideLeadership(currentRide.id, userId);
  return <RideLeadershipPanel ride={applyLeadership(currentRide, leadership.data)} userId={userId} leadership={leadership} />;
}
async function mount(userId, currentRide = ride) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><LivePanel currentRide={currentRide} userId={userId} /></QueryClientProvider>);
  await screen.findByRole('heading', { name: 'Leadership history' });
  return client;
}
const click = label => fireEvent.click(screen.getByRole('button', { name: label }));
const confirm = label => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }));

it('offers ownership only to accepted riders with confirmation and a revision', async () => {
  await mount('owner');
  const selector = screen.getByLabelText('Accepted rider');
  expect(within(selector).queryByRole('option', { name: 'Leela' })).toBeNull();
  fireEvent.change(selector, { target: { value: 'helper' } });
  fireEvent.change(screen.getByLabelText('Offer role'), { target: { value: 'OWNER' } });
  click('Offer ownership');
  expect(RidesAPI.offerRole).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/You remain the owner until Kiran accepts/);
  RidesAPI.offerRole.mockImplementation(async () => (snapshot = { ...base, revision: 5, offers: [{ id: 'handover', user_id: 'helper', role: 'OWNER' }] }));
  confirm('Offer ownership');
  await screen.findByText('Pending role offers');
  expect(RidesAPI.offerRole).toHaveBeenCalledWith('weekend', 'helper', 'OWNER', 4);
  expect(await screen.findByRole('button', { name: 'Cancel offer' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Accept offer' })).toBeNull();
});
it('requires the recipient to confirm a handover and shows the recorded result', async () => {
  snapshot.offers = [{ id: 'handover', user_id: 'helper', role: 'OWNER' }];
  RidesAPI.respondToRole.mockImplementation(async () => (snapshot = { ...base, owner_id: 'helper', revision: 5, history: [{ id: 'record', actor_id: 'helper', user_id: 'helper', role: 'OWNER', action: 'ACCEPTED' }] }));
  await mount('helper');
  expect(screen.queryByLabelText('Accepted rider')).toBeNull();
  click('Accept offer');
  expect(screen.getByRole('dialog')).toHaveAccessibleDescription(/current owner will become a rider/);
  confirm('Accept offer');
  await waitFor(() => expect(RidesAPI.respondToRole).toHaveBeenCalledWith('weekend', 'handover', 'accept', 4));
  expect(await screen.findByText('Kiran · accepted · Owner · Kiran')).toBeVisible();
});
it('forces a fresh decision after a stale response and never retries the write', async () => {
  RidesAPI.revokeRole.mockRejectedValue(Object.assign(new Error('stale'), { status: 409 }));
  await mount('owner');
  fireEvent.change(screen.getByLabelText('Accepted rider'), { target: { value: 'helper' } });
  click('Revoke role'); confirm('Revoke role');
  expect(await screen.findByRole('alert')).toHaveTextContent('Review the current details');
  expect(RidesAPI.revokeRole).toHaveBeenCalledExactlyOnceWith('weekend', 'helper', 4);
  expect(RidesAPI.leadership).toHaveBeenCalledTimes(2);
});
it('prevents stale open confirmations after another owner update', async () => {
  const client = await mount('owner');
  fireEvent.change(screen.getByLabelText('Accepted rider'), { target: { value: 'tail' } });
  click('Remove rider');
  snapshot = { ...base, revision: 5, history: [{ id: 'new-event', actor_id: 'owner', user_id: 'helper', role: 'CO_LEADER', action: 'REVOKED' }] };
  await client.invalidateQueries({ queryKey: ['rides', 'leadership'] });
  await screen.findByText('Anu · revoked · Co-leader · Kiran');
  confirm('Remove rider');
  expect(await screen.findByRole('alert')).toHaveTextContent('Leadership changed');
  expect(RidesAPI.removeParticipant).not.toHaveBeenCalled();
});
it.each([['helper', true], ['tail', false]])('gates operational permissions for %s', async (user, enabled) => {
  await mount(user);
  expect(Boolean(screen.queryByRole('button', { name: 'End ride' }))).toBe(enabled);
  expect(screen.queryByLabelText('Accepted rider')).toBeNull();
});
it('disables all leadership submissions while offline', async () => {
  await mount('owner');
  const original = Object.getOwnPropertyDescriptor(navigator, 'onLine');
  try {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    fireEvent(window, new Event('offline'));
    expect(screen.getByRole('button', { name: 'End ride' })).toBeDisabled();
  } finally {
    if (original) Object.defineProperty(navigator, 'onLine', original); else delete navigator.onLine;
    fireEvent(window, new Event('online'));
  }
});
it('identifies system migration entries for existing ride members', async () => {
  snapshot.history = [{ id: 'migration', actor_id: null, user_id: 'helper', role: 'CO_LEADER', action: 'MIGRATED' }];
  await mount('tail');
  expect(screen.getByText('System · migrated · Co-leader · Kiran')).toBeVisible();
});

it('enables an accepted co-leader immediately even when the enriched roster still says rider', async () => {
  const delayedRoster = { ...ride, participants: members.map(p => ({ ...p, role: 'RIDER' })), status: 'PLANNED' };
  snapshot = { ...base, roles: { owner: 'OWNER', helper: 'RIDER' }, offers: [{ id: 'offered', user_id: 'helper', role: 'CO_LEADER' }] };
  RidesAPI.respondToRole.mockImplementation(async () => (snapshot = { ...base, revision: 5, roles: { owner: 'OWNER', helper: 'CO_LEADER' } }));
  await mount('helper', delayedRoster);
  expect(screen.queryByRole('button', { name: 'Start ride' })).toBeNull();
  click('Accept offer'); confirm('Accept offer');
  expect(await screen.findByRole('button', { name: 'Start ride' })).toBeVisible();
  expect(screen.queryByLabelText('Accepted rider')).toBeNull();
});
