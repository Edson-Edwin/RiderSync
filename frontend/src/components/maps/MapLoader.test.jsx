import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { apiFetch, RidesAPI } from '../../api';
import MapLoader from './MapLoader';

vi.mock('../../api', async importOriginal => ({
  ...await importOriginal(), apiFetch: vi.fn(),
  RidesAPI: { get: vi.fn(), update: vi.fn(), listParticipants: vi.fn(), leadership: vi.fn() },
}));
const account = vi.hoisted(() => ({ id: 'viewer' }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: account }) }));
const startTracking = vi.hoisted(() => vi.fn());
vi.mock('../../context/LiveTrackingContext', () => ({ useLiveTracking: () => ({ startTracking }) }));
vi.mock('./MapCanvas', () => ({ default: () => null }));
vi.mock('./RideTools', () => ({
  default: ({ ride }) => <span>{ride.participants.map(person => person.full_name).join(', ')}</span>,
  RiderDetails: () => null,
}));

const ride = {
  id: 'ride', creator_id: 'viewer', privacy: 'PRIVATE', title: 'Club ride', updated_at: 'first',
  waypoints: [{ id: 'start', latitude: 1, longitude: 1 }, { id: 'end', latitude: 2, longitude: 2 }],
};
const participants = [
  { user_id: 'viewer', full_name: 'Organizer', status: 'ACCEPTED' },
  { user_id: 'guest', full_name: 'Pending rider', status: 'REQUESTED' },
];
const edit = () => screen.getByRole('button', { name: 'Edit shared ride route' });
const rosterState = () => document.querySelector('.ride-map-view')?.dataset.rosterState;
let client;
function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  const view = () => <QueryClientProvider client={client}><MemoryRouter initialEntries={['/maps/ride']}>
    <Routes><Route path="/maps/:rideId" element={<MapLoader key={account.id} />} /></Routes>
  </MemoryRouter></QueryClientProvider>;
  const page = render(view());
  return () => page.rerender(view());
}
beforeEach(() => {
  vi.resetAllMocks();
  account.id = 'viewer';
  RidesAPI.leadership.mockResolvedValue({ owner_id: 'viewer', roles: {} });
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllEnvs(); });

it('reuses a matching authorized result only for normal GraphQL polls', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'graphql');
  vi.stubEnv('VITE_RIDE_MAP_CONDITIONAL', 'true');
  const mapRevision = 'v'.repeat(43);
  const full = { data: { ride, participants }, extensions: { mapRevision } };
  const unchanged = { data: null, extensions: { mapRevision, unchanged: true } };
  const queryKey = ['rides', 'map-projection'];
  const lastRevision = () => JSON.parse(apiFetch.mock.calls.at(-1)[1].body).extensions.mapRevision;
  apiFetch.mockResolvedValue(full);
  const update = open();
  await screen.findByText('Pending rider');
  expect(lastRevision()).toBe('');

  apiFetch.mockResolvedValue(unchanged);
  await act(() => client.refetchQueries({ queryKey }));
  expect(lastRevision()).toBe(mapRevision);
  expect(rosterState()).toBe('ready');
  expect(screen.getByText('Pending rider')).toBeInTheDocument();
  apiFetch.mockResolvedValue(full);
  await act(() => client.invalidateQueries({ queryKey }));
  expect(lastRevision()).toBe('');
  window.dispatchEvent(new Event('online'));
  await act(() => client.refetchQueries({ queryKey }));
  expect(lastRevision()).toBe('');
  document.dispatchEvent(new Event('visibilitychange'));
  await act(() => client.refetchQueries({ queryKey }));
  expect(lastRevision()).toBe('');

  // Errors must take precedence over an unchanged token, even in an HTTP 200.
  apiFetch.mockResolvedValue({ ...unchanged, errors: [
    { path: ['ride'], message: 'Membership ended', extensions: { status: 403 } },
  ] });
  await act(() => client.refetchQueries({ queryKey }));
  expect(lastRevision()).toBe(mapRevision);
  expect(await screen.findByRole('alert')).toHaveTextContent('Membership ended');
  expect(screen.queryByText('Pending rider')).toBeNull();
  apiFetch.mockResolvedValue(unchanged);
  account.id = 'second';
  update();
  expect(await screen.findByRole('alert')).toHaveTextContent('Ride map unavailable');
  expect(lastRevision()).toBe('');
  expect(rosterState()).toBeUndefined();
});

it.each(['rest', 'graphql'])('opens waypoints on a slow %s roster with a single provisional read', async mode => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', mode);
  let finishCombined;
  apiFetch.mockImplementation(() => new Promise(resolve => { finishCombined = resolve; }));
  RidesAPI.get.mockResolvedValue({ ...ride, title: 'Route only', participants });
  open();
  await waitFor(() => expect(rosterState()).toBe('pending'));
  expect(RidesAPI.get).toHaveBeenCalledOnce();
  expect(RidesAPI.leadership).not.toHaveBeenCalled();
  expect(screen.getByTitle('My GPS Location')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Share my location with this ride' })).toBeNull();
  expect(screen.queryByText('Pending rider')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit shared ride route' })).toBeNull();
  const payload = { ride, participants };
  const response = mode === 'graphql' ? { data: payload } : payload;
  await act(async () => finishCombined(response));
  await waitFor(() => expect(rosterState()).toBe('ready'));
  expect(screen.getByTitle('My GPS Location')).toBeEnabled();
  expect(startTracking).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Share my location with this ride' }));
  expect(startTracking).toHaveBeenCalledExactlyOnceWith(ride.id);
  apiFetch.mockResolvedValue(response);
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'map-projection'] }));
  expect(RidesAPI.get).toHaveBeenCalledOnce();
});

it('ignores a route preview that arrives after the combined read denies access', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'graphql');
  let finishCombined, finishRoute;
  apiFetch.mockImplementation(() => new Promise(resolve => { finishCombined = resolve; }));
  RidesAPI.get.mockImplementation(() => new Promise(resolve => { finishRoute = resolve; }));
  open();
  await waitFor(() => expect(RidesAPI.get).toHaveBeenCalledOnce());
  await act(async () => finishCombined({ data: { ride: null }, errors: [
    { path: ['ride'], message: 'Access revoked', extensions: { status: 403 } },
  ] }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Access revoked');
  expect(RidesAPI.get.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finishRoute(ride));
  expect(rosterState()).toBeUndefined();
});

it('discards an older combined response after a fresh denial on the route read', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'rest');
  let finishCombined;
  apiFetch.mockImplementation(() => new Promise(resolve => { finishCombined = resolve; }));
  RidesAPI.get.mockRejectedValue(Object.assign(new Error('Access revoked'), { status: 403 }));
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Access revoked');
  await act(async () => finishCombined({ ride, participants }));
  expect(rosterState()).toBeUndefined();
});

it('cancels the first account’s pending route and skips the extra read for a quick new account', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'rest');
  let finishRoute;
  apiFetch.mockImplementationOnce(() => new Promise(() => {}));
  RidesAPI.get.mockImplementation(() => new Promise(resolve => { finishRoute = resolve; }));
  const update = open();
  await waitFor(() => expect(RidesAPI.get).toHaveBeenCalledOnce());
  account.id = 'second';
  apiFetch.mockResolvedValue({ ride: { ...ride, privacy: 'PUBLIC' }, participants: [] });
  update();
  await waitFor(() => expect(rosterState()).toBe('ready'));
  expect(RidesAPI.get.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finishRoute({ ...ride, title: 'First account only' }));
  await new Promise(resolve => setTimeout(resolve, 180));
  expect(RidesAPI.get).toHaveBeenCalledOnce();
  expect(client.getQueryData(['rides', 'map-projection', 'rest', 'ride', 'viewer'])).toBeUndefined();
  expect(rosterState()).toBe('ready');
});

it('renders the legacy ride before the separate roster finishes', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', '');
  let finishRoster;
  RidesAPI.get.mockResolvedValue(ride);
  RidesAPI.listParticipants.mockImplementation(() => new Promise(resolve => { finishRoster = resolve; }));
  open();
  await waitFor(() => expect(rosterState()).toBe('pending'));
  expect(RidesAPI.get).toHaveBeenCalledOnce();
  expect(apiFetch).not.toHaveBeenCalled();
  finishRoster(participants);
  await waitFor(() => expect(rosterState()).toBe('ready'));
});

it.each(['rest', 'graphql'])('keeps waypoints and clears protected roster and controls on a partial %s refresh', async mode => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', mode);
  const payload = { ride, participants };
  apiFetch.mockResolvedValue(mode === 'graphql' ? { data: payload } : payload);
  open();
  await screen.findByText('Pending rider');
  expect(rosterState()).toBe('ready');
  expect(edit()).toBeVisible();
  const [url, options] = apiFetch.mock.calls[0];
  expect(url).toBe(mode === 'graphql' ? '/rides/graphql' : '/rides/ride/map');
  if (mode === 'graphql') {
    expect(JSON.parse(options.body)).toEqual({ operationName: 'RideMap', variables: { rideId: 'ride' } });
  }
  expect(RidesAPI.listParticipants).not.toHaveBeenCalled();

  const partial = { ride, participants: null };
  apiFetch.mockResolvedValue({
    ...(mode === 'graphql' ? { data: partial } : partial),
    errors: [{ message: 'Roster unavailable', path: ['participants'], extensions: { status: 403 } }],
  });
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'map-projection'] }));
  await waitFor(() => expect(rosterState()).toBe('unavailable'));
  expect(screen.queryByText('Pending rider')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit shared ride route' })).toBeNull();
  expect(screen.getByText('Roster unavailable')).toBeInTheDocument();
});

it('drops the private map when GraphQL denies a previously visible ride', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'graphql');
  apiFetch.mockResolvedValue({ data: { ride, participants } });
  open();
  await waitFor(() => expect(rosterState()).toBe('ready'));
  apiFetch.mockResolvedValue({ data: { ride: null, participants: null },
    errors: [{ path: ['ride'], message: 'Membership ended', extensions: { status: 403 } }] });
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'map-projection'] }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Membership ended');
  expect(rosterState()).toBeUndefined();
  apiFetch.mockRejectedValue(Object.assign(new Error('Unavailable'), { status: 503 }));
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'map-projection'] }));
  expect(screen.getByRole('alert')).toHaveTextContent('Membership ended');
  expect(rosterState()).toBeUndefined();
});

it('keeps a public ride readable to an outsider with no editor or membership reads', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'graphql');
  const publicRide = { ...ride, creator_id: 'owner', privacy: 'PUBLIC' };
  apiFetch.mockResolvedValue({ data: { ride: publicRide,
    participants: [{ user_id: 'owner', status: 'ACCEPTED', full_name: 'Public organizer' }] } });
  open();
  expect(await screen.findByText('Public organizer')).toBeVisible();
  expect(rosterState()).toBe('ready');
  expect(screen.queryByRole('button', { name: 'Edit shared ride route' })).toBeNull();
  expect(RidesAPI.leadership).not.toHaveBeenCalled();
  expect(RidesAPI.get).not.toHaveBeenCalled();
});

it.each(['rest', 'graphql'])('preserves the unsaved editor and map through a temporary %s refresh failure', async mode => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', mode);
  const good = { ride, participants };
  const response = mode === 'rest' ? good : { data: good };
  apiFetch.mockResolvedValue(response);
  RidesAPI.get.mockResolvedValue(ride);
  open();
  await screen.findByText('Pending rider');
  const map = document.querySelector('.ride-map-view');
  fireEvent.click(edit());
  const visibility = await screen.findByLabelText('Visibility');
  fireEvent.change(visibility, { target: { value: 'PUBLIC' } });
  const save = screen.getByRole('button', { name: 'Save visibility and route' });
  if (mode === 'rest') apiFetch.mockRejectedValue(Object.assign(new Error('Unavailable'), { status: 503 }));
  else apiFetch.mockResolvedValue({ data: { ride: null }, errors: [{ path: ['ride'], extensions: { status: 503 } }] });
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'map-projection'] }));
  await waitFor(() => expect(rosterState()).toBe('unavailable'));
  expect(document.querySelector('.ride-map-view')).toBe(map);
  expect(screen.queryByText('Pending rider')).toBeNull();
  expect(screen.getByText(/Map refresh delayed/)).toBeInTheDocument();
  expect(save).toBeDisabled();
  expect(visibility).toHaveValue('PUBLIC');
  const partial = { ride, participants: null };
  apiFetch.mockResolvedValue({
    ...(mode === 'rest' ? partial : { data: partial }),
    errors: [{ path: ['participants'], message: 'Profiles unavailable', extensions: { status: 503 } }],
  });
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'map-projection'] }));
  expect(save).toBeDisabled();
  expect(visibility).toHaveValue('PUBLIC');
  apiFetch.mockResolvedValue(response);
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'map-projection'] }));
  await waitFor(() => expect(save).toBeEnabled());
  expect(visibility).toHaveValue('PUBLIC');
});

it('preserves a public map but immediately hides privileged data after a leadership denial', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'rest');
  apiFetch.mockResolvedValue({ ride: { ...ride, privacy: 'PUBLIC' }, participants });
  open();
  await screen.findByText('Pending rider');
  RidesAPI.leadership.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'leadership'] }));
  await waitFor(() => expect(rosterState()).toBe('unavailable'));
  expect(screen.queryByRole('button', { name: 'Edit shared ride route' })).toBeNull();
  expect(screen.queryByText('Pending rider')).toBeNull();
  expect(screen.getByText('Ride membership changed.')).toBeInTheDocument();
  RidesAPI.leadership.mockRejectedValue(Object.assign(new Error('Unavailable'), { status: 503 }));
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'leadership'] }));
  expect(rosterState()).toBe('unavailable');
  expect(screen.queryByText('Pending rider')).toBeNull();
});

it('discards an in-flight editor read and pending riders after an ownership transfer', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'rest');
  apiFetch.mockResolvedValue({ ride, participants });
  let finishEditRead;
  RidesAPI.get.mockImplementation(() => new Promise(resolve => { finishEditRead = resolve; }));
  open();
  await screen.findByText('Pending rider');
  fireEvent.click(edit());
  const { signal } = RidesAPI.get.mock.calls[0][1];
  RidesAPI.leadership.mockResolvedValue({ owner_id: 'successor', roles: { viewer: 'RIDER' } });
  await act(() => client.invalidateQueries({ queryKey: ['rides', 'leadership'] }));
  await waitFor(() => expect(signal.aborted).toBe(true));
  await act(async () => finishEditRead(ride));
  expect(screen.queryByText('Pending rider')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit shared ride route' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Publish route to all riders' })).toBeNull();
});

it('loads the full authorized edit revision and retains metadata the projection omitted', async () => {
  vi.stubEnv('VITE_RIDE_MAP_READ_MODE', 'rest');
  apiFetch.mockResolvedValue({ ride, participants });
  const stop = { kind: 'MEAL', dwell_minutes: 15, facilities: 'Water' };
  const full = { ...ride, description: 'Organizer notes', vehicle_profile: 'touring',
    image_url: 'https://example.test/image', scheduled_at: '2099-05-01T12:00:00Z', updated_at: 'second',
    waypoints: [ride.waypoints[0], { ...ride.waypoints[1], stop_plan: stop }] };
  RidesAPI.get.mockResolvedValue(full);
  RidesAPI.update.mockResolvedValue(full);
  open();
  await waitFor(() => expect(rosterState()).toBe('ready'));
  expect(RidesAPI.get).not.toHaveBeenCalled();
  fireEvent.click(edit());
  fireEvent.click(await screen.findByRole('button', { name: 'Publish route to all riders' }));
  await waitFor(() => expect(RidesAPI.update).toHaveBeenCalledOnce());
  expect(RidesAPI.update.mock.calls[0][1]).toMatchObject({
    title: full.title, description: full.description, image_url: full.image_url,
    vehicle_profile: full.vehicle_profile, scheduled_at: full.scheduled_at, expected_updated_at: 'second',
    waypoints: [{ id: 'start' }, { id: 'end', stop_plan: stop }],
  });
});
