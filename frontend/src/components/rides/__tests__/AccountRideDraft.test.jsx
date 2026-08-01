import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AccountRideDraftProvider } from '../AccountRideDraft';
import CreateRideForm from '../CreateRideForm';
import MapLoader from '../../maps/MapLoader';
import { newRideDraft } from '../../../lib/accountRideDraft';

vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('../../maps/GeospatialExplorer', () => ({ default: ({ rideDraft, onChangeRideDraft, publishAccountDraft }) =>
  <><p>{rideDraft.mapWaypoints.map(p => p.name).join(',')}</p>
    <button onClick={() => onChangeRideDraft({ mapWaypoints: [...rideDraft.mapWaypoints].reverse() })}>Reverse draft route</button>
    <button onClick={() => publishAccountDraft({ title: rideDraft.title })}>Explicit map publish</button></> }));
let server, api;
beforeEach(() => {
  sessionStorage.clear();
  server = { revision: 4, draft: { ...newRideDraft(), title: 'Saved Saturday ride', departure_date: '2000-01-01', step: 2,
    cover_upload_pending: true, waypoints: [{ id: 'a', name: 'A', latitude: null, longitude: null }, { id: 'b', name: 'B', latitude: 0, longitude: 0 }] } };
  api = { get: vi.fn(async () => server), publish: vi.fn(async () => ({ id: 'ride' })),
    save: vi.fn(async (revision, draft) => (server = { revision: revision + 1, draft })),
    remove: vi.fn(async revision => (server = { revision: revision + 1, draft: null })) };
});
afterEach(cleanup);
function show(children) {
  return render(<React.StrictMode><MemoryRouter><QueryClientProvider client={new QueryClient()}>
    <AccountRideDraftProvider api={api} userId="owner">{children}</AccountRideDraftProvider>
  </QueryClientProvider></MemoryRouter></React.StrictMode>);
}
it('restores the form at its route step with incomplete fields and asks before discarding', async () => {
  show(<CreateRideForm />);
  expect(await screen.findByPlaceholderText('Search starting point...')).toHaveValue('A');
  expect(screen.getByPlaceholderText('Search destination...')).toHaveValue('B');
  expect(screen.getByText(/Cover incomplete/)).toBeVisible();
  expect(api.publish).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }));
  expect(api.remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm discard' }));
  expect(await screen.findByLabelText(/Ride Title/)).toHaveValue('');
  expect(api.remove).toHaveBeenCalledWith(4, expect.any(AbortSignal));
});
it('persists a complete HTTPS cover but excludes incomplete or credentialed URLs from recovery', async () => {
  server.draft.step = 1;
  show(<CreateRideForm />);
  const input = await screen.findByPlaceholderText('Or paste cover image URL (https://...)');
  fireEvent.change(input, { target: { value: 'https://user:secret@example.test/cover' } });
  fireEvent.change(screen.getByLabelText(/Ride Title/), { target: { value: 'My changes' } });
  await waitFor(() => expect(api.save).toHaveBeenCalledWith(4, expect.objectContaining({ title: 'My changes', image_url: '', cover_upload_pending: true }), expect.any(AbortSignal)));
  expect(JSON.stringify(sessionStorage)).not.toContain('secret');
  fireEvent.change(input, { target: { value: 'https://images.example.test/cover?v=2' } });
  await waitFor(() => expect(server.draft).toMatchObject({ image_url: 'https://images.example.test/cover?v=2', cover_upload_pending: false }));
});
it('shares the canonical account draft with the map and saves raw waypoint order on editing', async () => {
  show(<MapLoader editingDraft />);
  await screen.findByText('A,B');
  expect(api.publish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Reverse draft route' }));
  await waitFor(() => expect(server.draft.waypoints.map(p => p.id)).toEqual(['b','a']));
  expect(server.draft.waypoints[1].latitude).toBeNull();
  expect(api.publish).not.toHaveBeenCalled();
});
