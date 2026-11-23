import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import RideDetailsPane from '../RideDetailsPane';
import { TrackingAPI } from '../../../api';
import { useLiveTracking } from '../../../context/LiveTrackingContext';

vi.mock('../../../api', () => ({ TrackingAPI: { createWebSocket: vi.fn() } }));
vi.mock('../../../context/LiveTrackingContext', () => ({ useLiveTracking: vi.fn() }));
const user = { id: 'rider-one', full_name: 'Test Rider', role: 'ROLE_USER' };
const ride = { id: 'ride-one', creator_id: user.id, title: 'Test ride', status: 'PUBLISHED', privacy: 'PRIVATE', join_code: 'RIDE123', scheduled_at: '2027-01-15T09:00:00Z', total_distance_km: 80, estimated_duration_min: 120, waypoints: [{ sequence_order: 1, location_name: 'End' }, { sequence_order: 0, location_name: 'Start' }], participants: [{ user_id: user.id, full_name: user.full_name, status: 'ACCEPTED' }, { user_id: 'other', full_name: 'Other Rider', status: 'ACCEPTED' }, { user_id: 'other', full_name: 'Other Rider', status: 'ACCEPTED' }] };
let tracking, stream;
beforeEach(() => {
  vi.clearAllMocks();
  tracking = { isTracking: true, trackingRideId: ride.id, sharingStatus: 'sharing', startTracking: vi.fn(), stopTracking: vi.fn() };
  useLiveTracking.mockReturnValue(tracking);
  stream = { close: vi.fn() }; TrackingAPI.createWebSocket.mockReturnValue(stream);
});
const load = props => render(<MemoryRouter><RideDetailsPane selectedRide={ride} user={user} {...props} /></MemoryRouter>);

it('gives only the ride owner an entry to manage event listing consent', () => {
  const owner = load({});
  expect(screen.getByRole('button', {name:'Manage event listings'})).toBeVisible();
  owner.unmount();
  load({user:{id:'other'}});
  expect(screen.queryByRole('button', {name:'Manage event listings'})).toBeNull();
});

it('preserves map, chat, invite, deletion, route order and unique participants', () => {
  const map = vi.fn(), invite = vi.fn(), remove = vi.fn();
  const view = load({ onOpenMapWithRide: map, onShowInviteModal: invite, onDeleteRide: remove, liveLocations: [{ user_id: 'other', timestamp: new Date().toISOString(), age_seconds: 0 }] });
  fireEvent.click(screen.getByRole('button', { name: 'View Map' })); expect(map).toHaveBeenCalledWith(ride);
  expect(screen.getByRole('link', { name: 'Ride group chat' })).toHaveAttribute('href', '/rides/ride-one/chat');
  fireEvent.click(screen.getByRole('button', { name: 'Invite' })); expect(invite).toHaveBeenCalledWith(true, expect.any(HTMLButtonElement));
  fireEvent.click(screen.getByRole('button', { name: 'Delete Ride' })); expect(remove).toHaveBeenCalledWith(ride.id, expect.anything());
  expect([...view.container.querySelectorAll('.ride-details-route strong')].map(node => node.textContent)).toEqual(['Start', 'End']);
  expect(screen.getAllByText('Other Rider')).toHaveLength(1);
  expect(screen.getByText('Other Rider')).toBeVisible();
  expect(view.container.querySelector('details, summary')).toBeNull();
  expect(screen.getAllByRole('img', { name: 'Location available' })).toHaveLength(2);
  expect(screen.getByText('80 km')).toBeVisible(); expect(screen.getByText('2h 0m')).toBeVisible();
  view.unmount(); expect(stream.close).toHaveBeenCalledOnce();
});

it.each([
  ['leader', user, ride, false, true, false],
  ['new rider', user, { ...ride, privacy: 'PUBLIC', creator_id: 'leader', participants: [] }, true, false, false],
  ['lowercase public ride visitor', user, { ...ride, privacy: 'public', creator_id: 'leader', participants: [] }, true, false, false],
  ['lookalike public setting', user, { ...ride, privacy: 'publıc', creator_id: 'leader', participants: [] }, false, false, false],
  ['padded public setting', user, { ...ride, privacy: ' PUBLIC ', creator_id: 'leader', participants: [] }, false, false, false],
  ['private ride visitor', user, { ...ride, creator_id: 'leader', participants: [] }, false, false, false],
  ['unknown visibility visitor', user, { ...ride, privacy: 'FRIENDS', creator_id: 'leader', participants: [] }, false, false, false],
  ['member', user, { ...ride, creator_id: 'leader' }, false, false, true],
  ['admin who is not leader', { ...user, role: 'ROLE_ADMIN' }, { ...ride, creator_id: 'leader' }, false, false, true],
  ['co-leader', user, { ...ride, creator_id: 'leader', participants: [{ user_id: user.id, role: 'CO_LEADER', status: 'ACCEPTED' }] }, false, true, true],
  ['legacy leader without ownership', user, { ...ride, creator_id: 'leader', participants: [{ user_id: user.id, role: 'LEADER', status: 'ACCEPTED' }] }, false, false, true],
  ['unaccepted co-leader', user, { ...ride, creator_id: 'leader', participants: [{ user_id: user.id, role: 'CO_LEADER', status: 'INVITED' }] }, false, false, false],
  ['finished ride visitor', user, { ...ride, creator_id: 'leader', participants: [], status: 'COMPLETED' }, false, false, false],
  ['signed out visitor', null, { ...ride, creator_id: 'leader', participants: [] }, false, false, false],
])('shows the correct actions for a %s', (_name, currentUser, currentRide, canJoin, canInvite, canExit) => {
  const join = vi.fn();
  load({ selectedRide: currentRide, user: currentUser, onJoinRide: join, onLeaveRide: vi.fn(), onShowInviteModal: vi.fn() });
  expect(Boolean(screen.queryByRole('button', { name: 'Join Ride' }))).toBe(canJoin);
  expect(Boolean(screen.queryByRole('button', { name: 'Invite' }))).toBe(canInvite);
  expect(Boolean(screen.queryByRole('button', { name: 'Exit Ride' }))).toBe(canExit);
  if (canJoin) {
    fireEvent.click(screen.getByRole('button', { name: 'Join Ride' }));
    expect(join).toHaveBeenCalledWith(currentRide.id);
  }
});

it('handles absent route data without inventing stops and remains safe when the ride arrives later', () => {
  const view = load({ selectedRide: null, liveLocations: null });
  view.rerender(<MemoryRouter><RideDetailsPane selectedRide={{ id: 'another', title: 'No route' }} user={user} /></MemoryRouter>);
  expect(screen.getByText('No route stops have been added yet.')).toBeVisible();
  expect(screen.queryByText(/Kollam|Pathanamthitta|Wayanad/)).not.toBeInTheDocument();
  expect(screen.getByText('Not scheduled')).toBeVisible();
});

it('shows an explicitly immediate departure while the leader is preparing to start', () => {
  load({ selectedRide: { ...ride, departure_mode: 'IMMEDIATE', scheduled_at: null, status: 'PLANNED' } });
  expect(screen.getByText('Immediate departure')).toBeVisible();
  expect(screen.getByText('PLANNED')).toBeVisible();
});

it('keeps join and exit actions gated by membership and prevents repeated pending actions', () => {
  const join = vi.fn(), leave = vi.fn();
  const outsiderRide = { ...ride, privacy: 'PUBLIC', creator_id: 'leader', participants: [] };
  const view = load({ selectedRide: outsiderRide, onJoinRide: join, onLeaveRide: leave, joining: true });
  expect(screen.getByRole('button', { name: 'Joining…' })).toBeDisabled();
  expect(screen.queryByRole('link', { name: 'Ride group chat' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Live location sharing' })).not.toBeInTheDocument();
  view.rerender(<MemoryRouter><RideDetailsPane selectedRide={outsiderRide} user={user} membershipKnown onLeaveRide={leave} leaving /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'Leaving…' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Ride group chat' })).toBeVisible();
});

it('shows copy failures accurately and confirms success only after the clipboard resolves', async () => {
  const clipboard = { writeText: vi.fn().mockRejectedValueOnce(new Error('Not allowed')).mockResolvedValueOnce(undefined) };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  const notice = vi.fn(); load({ onSuccessMsg: notice });
  fireEvent.click(screen.getByRole('button', { name: 'Code: RIDE123' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Copy this join code: RIDE123'); expect(notice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Code: RIDE123' }));
  await waitFor(() => expect(notice).toHaveBeenCalledWith('Join code copied to clipboard!'));
  expect(clipboard.writeText).toHaveBeenCalledWith('RIDE123');
});

it('preserves sharing control and displays server/GPS failures inside the sheet', () => {
  tracking.sharingStatus = 'error'; tracking.sharingError = 'Sharing unavailable; retrying';
  load({ actionError: 'Could not leave ride' });
  expect(screen.getByRole('alert')).toHaveTextContent('Could not leave ride');
  expect(screen.getByText('Sharing unavailable; retrying')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Stop Sharing' })); expect(tracking.stopTracking).toHaveBeenCalledOnce();
});

it('copies a shareable install and join URL preserving the code supplied by the leader', async () => {
  const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
  load({ selectedRide: { ...ride, join_code: 'aB3xY7kQ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Invite link copied');
  expect(clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/join/aB3xY7kQ`);
});

it('ages a quiet rider and ignores delayed updates after a stop', () => {
  vi.useFakeTimers();
  const stamp = new Date().toISOString();
  const view = load({ liveLocations: [{ user_id: 'other', timestamp: stamp, age_seconds: 20 }] });
  try {
    expect(screen.getByRole('img', { name: 'Location delayed' })).toBeVisible();
    act(() => vi.advanceTimersByTime(15000));
    expect(screen.getByRole('img', { name: 'Last known location' })).toBeVisible();
    act(() => stream.onmessage({ data: JSON.stringify({ user_id: 'other', timestamp: stamp, speed_kmh: -1 }) }));
    act(() => stream.onmessage({ data: JSON.stringify({ user_id: 'other', timestamp: stamp, age_seconds: 0 }) }));
    expect(screen.getByRole('img', { name: 'Stopped sharing' })).toBeVisible();
  } finally { view.unmount(); vi.useRealTimers(); }
});

it('shows Invite friends as a separate step after publication and reports the in-app result', () => {
  const openInvite = vi.fn();
  load({ justPublished: true, onShowInviteModal: openInvite, inviteReceiptEmail: 'friend@example.test' });
  expect(screen.getByText('Ride published.')).toHaveAttribute('role', 'status');
  expect(screen.getByText(/Invitation added for friend@example.test/)).toHaveTextContent('The rider can review it in RiderSync.');
  expect(screen.queryByRole('button', { name: 'Invite', exact: true })).toBeNull();
  const next = screen.getByRole('button', { name: 'Invite friends' });
  fireEvent.click(next);
  expect(openInvite).toHaveBeenCalledWith(true, next);
});

it('only offers the leader an invite while the ride is accepting new invitations', () => {
  load({ selectedRide: { ...ride, status: 'ACTIVE' }, onShowInviteModal: vi.fn() });
  expect(screen.queryByRole('button', { name: 'Invite', exact: true })).toBeNull();
});

it('opens an active ride with sharing off and only publishes after the rider chooses an audience', () => {
  tracking.isTracking = false;
  tracking.trackingRideId = null;
  load({ selectedRide: { ...ride, status: 'ACTIVE' } });
  expect(tracking.startTracking).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'Manage private family sharing' })).toHaveAttribute('href', '/rides/ride-one/family-sharing');
  fireEvent.click(screen.getByRole('button', { name: 'Share with ride members' }));
  expect(tracking.startTracking).toHaveBeenCalledWith('ride-one', ride.title);
});
