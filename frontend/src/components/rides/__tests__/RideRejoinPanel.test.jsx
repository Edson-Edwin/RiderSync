import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import RideRejoinPanel from '../RideRejoinPanel';
import { RidesAPI, RoutingAPI } from '../../../api';

vi.mock('../../../api', () => ({ RidesAPI: { rejoin: vi.fn(), rejoinAction: vi.fn() }, RoutingAPI: { rejoinEstimate: vi.fn() } }));
const ride = { id: 'club', vehicle_profile: 'car', creator_id: 'owner', status: 'ACTIVE', participants: [
  { user_id: 'owner', full_name: 'Anu', status: 'ACCEPTED' }, { user_id: 'friend', full_name: 'Neha', status: 'ACCEPTED' },
] };
const proposed = { id: 'plan', user_id: 'friend', revision: 4, status: 'PROPOSED', stop_name: 'Tea stall', latitude: 10, longitude: 76 };
let snapshot, gps;
beforeEach(() => {
  vi.resetAllMocks();
  snapshot = { ride_status: 'ACTIVE', revision: 4, can_manage: false, plans: [proposed], candidates: [{ id: 'wp', name: 'Tea stall', latitude: 10, longitude: 76 }] };
  RidesAPI.rejoin.mockImplementation(async () => snapshot);
  gps = vi.fn(success => success({ timestamp: Date.now(), coords: { latitude: 9, longitude: 75, accuracy: 12 } }));
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: gps } });
});
async function mount(id = 'friend') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><RideRejoinPanel ride={ride} userId={id} /></QueryClientProvider>);
  await screen.findByText(snapshot.plans[0].status === 'PROPOSED' ? 'Awaiting rider response' : 'Stop agreed');
  return client;
}
it('uses the rider’s plan revision and requires acceptance before requesting a one-time road estimate', async () => {
  snapshot.revision = 12;
  const client = await mount();
  expect(screen.queryByRole('button', { name: 'Estimate from my location' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Accept this stop' }));
  RidesAPI.rejoinAction.mockImplementation(async () => (snapshot = { ...snapshot, revision: 13, plans: [{ ...proposed, status: 'ACCEPTED', revision: 13 }] }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Accept this stop' }));
  const estimate = await screen.findByRole('button', { name: 'Estimate from my location' });
  expect(RidesAPI.rejoinAction).toHaveBeenCalledExactlyOnceWith('club', { action: 'ACCEPT', revision: 4 });
  expect(gps).not.toHaveBeenCalled();
  RoutingAPI.rejoinEstimate.mockResolvedValue({ duration_seconds: 420, distance_meters: 2500, geometry: { coordinates: [[75,9],[76,10]] } });
  fireEvent.click(estimate);
  expect(await screen.findByText(/2.5 km · about 7 min/)).toBeVisible();
  expect(RoutingAPI.rejoinEstimate).toHaveBeenCalledWith({ latitude: 9, longitude: 75 }, { latitude: 10, longitude: 76 }, 'car', expect.any(AbortSignal));
  expect(gps).toHaveBeenCalledOnce();
  snapshot = { ...snapshot, revision: 14, plans: [{ ...proposed, revision: 14, stop_name: 'New bridge' }] };
  await client.invalidateQueries({ queryKey: ['rides', 'rejoin'] });
  await screen.findByText('New bridge');
  expect(screen.queryByText(/about 7 min/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Open directions/ })).toBeNull();
});
it('discards an acceptance when the organizer changes stops before confirmation', async () => {
  const client = await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Accept this stop' }));
  snapshot = { ...snapshot, plans: [{ ...proposed, revision: 5, stop_name: 'New bridge' }] };
  await client.invalidateQueries({ queryKey: ['rides', 'rejoin'] });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByText(/Review the latest response/)).toBeVisible();
  expect(RidesAPI.rejoinAction).not.toHaveBeenCalled();
});
it.each(['old origin', 'inaccurate origin', 'approximate provider', 'provider unavailable'])('withholds ETA for %s', async kind => {
  snapshot.plans = [{ ...proposed, status: 'ACCEPTED' }];
  gps.mockImplementation(success => success({ timestamp: Date.now() - (kind === 'old origin' ? 70000 : 0), coords: { latitude: 9, longitude: 75, accuracy: kind === 'inaccurate origin' ? 1200 : 12 } }));
  if (kind === 'provider unavailable') RoutingAPI.rejoinEstimate.mockRejectedValue(new Error('502'));
  else RoutingAPI.rejoinEstimate.mockResolvedValue({ approximate: true, duration_seconds: 180, distance_meters: 2000, geometry: { coordinates: [[75,9],[76,10]] } });
  await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Estimate from my location' }));
  await screen.findByRole('alert');
  expect(screen.queryByText(/Estimated road travel/)).toBeNull();
  if (kind.endsWith('origin')) expect(RoutingAPI.rejoinEstimate).not.toHaveBeenCalled();
});
it('rechecks the accepted destination before opening external directions and drops a cancelled route', async () => {
  snapshot.plans = [{ ...proposed, status: 'ACCEPTED' }];
  await mount();
  snapshot = { ...snapshot, revision: 5, plans: [{ ...proposed, revision: 5, status: 'CANCELLED' }] };
  fireEvent.click(screen.getByRole('button', { name: 'Open directions to Tea stall' }));
  expect(await screen.findByText('Cancelled', { exact: true })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Open directions/ })).toBeNull();
  expect(gps).not.toHaveBeenCalled();
  expect(RidesAPI.rejoin).toHaveBeenCalledTimes(2);
});
it('explains a server conflict, fetches the replacement plan and never replays the rejected write', async () => {
  await mount();
  fireEvent.click(screen.getByRole('button', { name: 'Accept this stop' }));
  RidesAPI.rejoinAction.mockImplementation(async () => {
    snapshot = { ...snapshot, revision: 5, plans: [{ ...proposed, revision: 5, stop_name: 'Café' }] };
    throw Object.assign(new Error('Conflict'), { status: 409 });
  });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Accept this stop' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Review the latest stop and response');
  expect(await screen.findByText('Café')).toBeVisible();
  expect(RidesAPI.rejoinAction).toHaveBeenCalledTimes(1);
});
