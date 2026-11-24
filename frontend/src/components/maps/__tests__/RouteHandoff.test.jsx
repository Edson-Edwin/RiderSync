import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RidesAPI } from '../../../api';
import RouteHandoff from '../RouteHandoff';

vi.mock('../../../api', () => ({ RidesAPI: { get: vi.fn() } }));
vi.mock('../../rides/RideUpdatePush', () => ({ default: () => null }));
afterEach(cleanup);
const ride = { id: 'private-ride', title: 'Club loop', status: 'PLANNED', waypoints: [
  { id: 'start', name: 'Old gate', lat: 11, lon: 78, sequence_order: 0 },
] };

function show(savedRide = ride) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <RouteHandoff ride={savedRide} userId="rider" waypoints={ride.waypoints} />
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Open stops in Google Maps' }));
}

it('opens only the latest reviewed points in order and preserves an unplaced checkpoint', async () => {
  RidesAPI.get.mockResolvedValue({ ...ride, waypoints: [
    { id: 'finish', name: 'Finish', latitude: 10, longitude: 75, sequence_order: 2 },
    { id: 'checkpoint', name: 'Checkpoint', latitude: ' ', longitude: 0, sequence_order: 1 },
    { id: 'start', name: 'New gate', latitude: 0, longitude: 0, sequence_order: 0 },
  ] });
  show();
  expect(screen.queryAllByRole('link')).toHaveLength(0);
  await screen.findByText('Meet at New gate');
  fireEvent.click(screen.getByRole('button', { name: 'Continue to directions' }));
  const rows = within(await screen.findByRole('list', { name: 'Ordered destinations' })).getAllByRole('listitem');
  expect(rows).toHaveLength(3);
  const start = within(rows[0]).getByRole('link', { name: 'Open stop 1, New gate in Google Maps' });
  expect(start).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=0,0');
  expect(start).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(within(rows[1]).getByText(/Coordinates missing/)).toBeVisible();
  expect(within(rows[1]).queryByRole('link')).toBeNull();
  expect(within(rows[2]).getByRole('link', { name: /Open stop 3, Finish/ })).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=10,75');
});

it('blocks cancelled and inaccessible plans before exposing any external destination', async () => {
  RidesAPI.get.mockResolvedValue({ ...ride, status: 'CANCELLED' });
  show();
  await screen.findByText('The organizer cancelled this ride.');
  expect(screen.getByRole('button', { name: 'Continue to directions' })).toBeDisabled();
  expect(screen.queryByRole('link')).toBeNull();
  cleanup();
  RidesAPI.get.mockRejectedValue(Object.assign(new Error('Access denied'), { status: 403 }));
  show();
  await screen.findByText('Access to this ride is unavailable.');
  expect(screen.queryByRole('link')).toBeNull();
});

it('allows a local plan to hand off without a ride or a routing result', async () => {
  show(null);
  const link = await screen.findByRole('link', { name: /Open stop 1, Old gate/ });
  expect(link).toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=11,78');
});
