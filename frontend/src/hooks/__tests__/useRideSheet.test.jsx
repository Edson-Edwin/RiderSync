import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RidesAPI } from '../../api';
import { memberViewKey, useRideSheet } from '../useRideSheet';

vi.mock('../../api', () => ({
  RidesAPI: { memberView: vi.fn(), listParticipants: vi.fn(), get: vi.fn(), leadership: vi.fn(), membership: vi.fn(), rollCall: vi.fn() },
}));

const ride = { id: 'ride', creator_id: 'owner', title: 'Ride', privacy: 'PUBLIC' };
const member = { ride_id: ride.id, user_id: 'owner', status: 'ACCEPTED', member: true };
const view = {
  ride, membership: member, leadership: { owner_id: 'owner', roles: { owner: 'OWNER' }, offers: [{ id: 'offer' }] },
  roll_call: { revision: 1, can_manage: true },
};
const roster = [{ user_id: 'owner', status: 'ACCEPTED' }, { user_id: 'pending', status: 'INVITED' }];
const failure = status => Object.assign(new Error('Unavailable'), { status });
let client;
const advance = async ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
function open() {
  return renderHook(userId => useRideSheet(ride, userId), {
    initialProps: 'owner',
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.stubEnv('VITE_RIDE_MEMBER_VIEW', 'true');
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  RidesAPI.memberView.mockResolvedValue(view);
  RidesAPI.listParticipants.mockResolvedValue(roster);
  RidesAPI.get.mockResolvedValue(ride);
  RidesAPI.membership.mockResolvedValue(member);
  RidesAPI.leadership.mockResolvedValue(view.leadership);
  RidesAPI.rollCall.mockResolvedValue(view.roll_call);
});

afterEach(() => { cleanup(); client.clear(); vi.unstubAllEnvs(); vi.useRealTimers(); });

it('fetches two scheduled reads every five seconds and refreshes both on mutation invalidation', async () => {
  const { result } = open();
  await advance(20);
  expect(result.current.viewerRole).toBe('OWNER');
  expect(result.current.leadership.data).toEqual(view.leadership);
  expect(result.current.rollCall.data).toEqual(view.roll_call);
  expect(result.current.admission.data).toEqual(member);
  expect(result.current.selectedRide.participants).toEqual([{ ...roster[0], role: 'OWNER' }, roster[1]]);
  vi.clearAllMocks();
  await advance(15000);
  expect(RidesAPI.memberView).toHaveBeenCalledTimes(3);
  expect(RidesAPI.listParticipants).toHaveBeenCalledTimes(3);
  for (const api of ['get', 'leadership', 'membership', 'rollCall']) expect(RidesAPI[api]).not.toHaveBeenCalled();
  RidesAPI.memberView.mockResolvedValue({ ...view, roll_call: { revision: 2 } });
  await act(async () => client.invalidateQueries({ queryKey: ['rides'] }));
  await advance(10);
  expect(RidesAPI.memberView).toHaveBeenCalledTimes(4);
  expect(RidesAPI.listParticipants).toHaveBeenCalledTimes(4);
  expect(result.current.rollCall.data.revision).toBe(2);
  await act(async () => result.current.rollCall.refetch());
  expect(RidesAPI.memberView).toHaveBeenCalledTimes(5);
});

it.each([401, 403, 404])('clears all member panels on %i and cannot revive them after a later outage', async status => {
  const { result } = open();
  await advance(20);
  RidesAPI.memberView.mockRejectedValueOnce(failure(status)).mockRejectedValue(failure(503));
  await advance(5000);
  expect(result.current.denied).toBe(true);
  expect(result.current.selectedRide).toBeNull();
  expect(result.current.leadership.data).toBeUndefined();
  expect(result.current.rollCall.data).toBeUndefined();
  expect(result.current.admission.data).toBeUndefined();
  expect(client.getQueryData(memberViewKey('ride', 'owner'))).toEqual({ denied: true });
  await advance(5000);
  expect(result.current.selectedRide).toBeNull();
  expect(RidesAPI.get).not.toHaveBeenCalled();
});

it('masks a denied roster independently of the successful member view', async () => {
  const { result } = open();
  await advance(20);
  RidesAPI.listParticipants.mockRejectedValue(failure(403));
  await advance(5000);
  expect(result.current.denied).toBe(true);
  expect(result.current.selectedRide).toBeNull();
  expect(result.current.rollCall.data).toBeUndefined();
});

it('never shows a previous identity while the new account is loading and rejects a mismatched response', async () => {
  const { result, rerender } = open();
  await advance(20);
  expect(result.current.viewerRole).toBe('OWNER');
  rerender('new-user');
  expect(result.current.selectedRide).toBeNull();
  expect(result.current.leadership.data).toBeUndefined();
  await advance(20);
  expect(result.current.denied).toBe(true);
  expect(client.getQueryData(memberViewKey('ride', 'owner'))).toBeUndefined();
  expect(result.current.selectedRide).toBeNull();
});

it('hides pending roster rows immediately on leadership downgrade', async () => {
  const { result } = open();
  await advance(20);
  RidesAPI.memberView.mockResolvedValue({
    ...view, leadership: { owner_id: 'new-owner', roles: { owner: 'RIDER' } }, roll_call: { can_manage: false },
  });
  await advance(5000);
  expect(result.current.viewerRole).toBe('RIDER');
  expect(result.current.selectedRide.participants.some(person => person.user_id === 'pending')).toBe(false);
});

it.each([404, 405])('falls back on an older server responding %i without polling an unsupported endpoint', async status => {
  RidesAPI.memberView.mockRejectedValue(failure(status));
  const { result } = open();
  await advance(50);
  await advance(20);
  expect(result.current.viewerRole).toBe('OWNER');
  expect(result.current.rollCall.data).toEqual(view.roll_call);
  await advance(5100);
  expect(RidesAPI.memberView).toHaveBeenCalledOnce();
  for (const api of ['get', 'leadership', 'membership', 'rollCall']) expect(RidesAPI[api]).toHaveBeenCalledTimes(2);
});

it('allows an authorized public preview for a guest denied the member endpoint', async () => {
  client.setQueryData(['rides', 'membership', 'owner', 'ride'], member);
  client.setQueryData(['rides', 'roll-call', 'owner', 'ride'], view.roll_call);
  client.setQueryData(['rides', 'leadership', 'owner', 'ride'], view.leadership);
  RidesAPI.memberView.mockRejectedValue(failure(403));
  RidesAPI.get.mockResolvedValue({ ...ride, creator_id: 'another' });
  RidesAPI.listParticipants.mockResolvedValue([]);
  RidesAPI.membership.mockResolvedValue({ status: 'NOT_MEMBER', member: false });
  const { result } = open();
  await advance(50);
  await advance(20);
  expect(result.current.selectedRide.title).toBe('Ride');
  expect(result.current.admission.data.member).toBe(false);
  expect(RidesAPI.leadership).not.toHaveBeenCalled();
  expect(RidesAPI.rollCall).not.toHaveBeenCalled();
  expect(result.current.rollCall.data).toBeUndefined();
  expect(result.current.leadership.data).toBeUndefined();
  RidesAPI.memberView.mockResolvedValue(view);
  await act(async () => client.invalidateQueries({ queryKey: ['rides'] }));
  await advance(20);
  expect(result.current.admission.isMemberView).toBe(true);
  expect(result.current.rollCall.data).toEqual(view.roll_call);
});

it('keeps the original five scheduled reads when the switch is off', async () => {
  vi.stubEnv('VITE_RIDE_MEMBER_VIEW', '');
  open();
  await advance(50);
  await advance(20);
  vi.clearAllMocks();
  await advance(5100);
  expect(RidesAPI.memberView).not.toHaveBeenCalled();
  for (const api of ['get', 'leadership', 'membership', 'rollCall', 'listParticipants']) expect(RidesAPI[api]).toHaveBeenCalledOnce();
});
