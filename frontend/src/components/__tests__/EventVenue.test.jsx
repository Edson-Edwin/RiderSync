import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CreateEventForm from '../events/CreateEventForm';
import EventDetail from '../events/EventDetail';
import { eventsApi, useUpdateEventMutation } from '../../api';

vi.mock('../../api', () => ({
  eventsApi: { getEvent: vi.fn() },
  useCreateEventMutation: () => ({}),
  useUpdateEventMutation: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'organizer' } }) }));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({}) }));

const kochi = {
  id: 'ride', creator_id: 'organizer', title: 'Sunday meetup', event_type: 'MEETUP',
  status: 'PUBLISHED', description: 'Sunday breakfast with the club.',
  start_at: '2028-11-22T07:00:00Z', visibility: 'PRIVATE',
  location: { location_name: 'Kochi Cafe', address: 'Church Street', city: 'Kochi',
    state: 'Kerala', country: 'India', latitude: 9.01, longitude: 76.01 },
};
const delhi = { location_name: 'Delhi Cafe', address: 'Delhi Cafe, Market Road', city: 'New Delhi',
  state: 'Delhi', country: 'India', latitude: 28.61, longitude: 77.2 };

function open(path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/events/:id/edit" element={<CreateEventForm />} />
      <Route path="/events/:id" element={<EventDetail />} />
    </Routes>
  </MemoryRouter></QueryClientProvider>);
}

beforeEach(() => { eventsApi.getEvent.mockResolvedValue(kochi); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('moves a published meetup across cities and uses the persisted pin after reopening', async () => {
  const save = vi.fn(async ({ eventData }) => {
    expect(eventData).toMatchObject({ ...delhi, event_type: 'CHARITY' });
    expect(eventData).not.toHaveProperty('visibility');
    eventsApi.getEvent.mockResolvedValue({
      ...kochi, event_type: 'CHARITY', location: delhi, venue_changed_at: '2026-11-18T10:00:00Z',
    });
  });
  useUpdateEventMutation.mockReturnValue({ mutateAsync: save });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true, json: async () => [{ name: delhi.location_name, display_name: delhi.address,
      lat: '28.61', lon: '77.2', address: { city: delhi.city, state: delhi.state, country: delhi.country } }],
  }));

  const edit = open('/events/ride/edit');
  const venueInput = await screen.findByLabelText(/Venue Name/);
  fireEvent.change(venueInput, { target: { value: 'Delhi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Confirm the map pin');
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: /Delhi Cafe/ }));
  const preview = screen.getByRole('region', { name: 'Updated venue preview' });
  expect(preview).toHaveTextContent('Kochi Cafe');
  expect(preview).toHaveTextContent('Delhi Cafe');
  expect(preview).toHaveTextContent('28.61, 77.2');
  fireEvent.click(screen.getByRole('button', { name: /Charity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await screen.findByText('Venue changed.');
  edit.unmount();

  open('/events/ride');
  expect(await screen.findByText('Venue changed.')).toBeVisible();
  expect(screen.getByText('Delhi Cafe')).toBeVisible();
  expect(screen.getByRole('link', { name: /View on Google Maps/ }))
    .toHaveAttribute('href', 'https://www.google.com/maps?q=28.61,77.2');
});

it('retains the edit after an invalid manual pin and permits a valid zero coordinate', async () => {
  const save = vi.fn().mockResolvedValue({});
  useUpdateEventMutation.mockReturnValue({ mutateAsync: save });
  open('/events/ride/edit');
  const latitude = await screen.findByLabelText('Latitude');
  fireEvent.change(latitude, { target: { value: '91' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(latitude).toHaveAccessibleDescription('Enter a latitude between −90 and 90.');
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(latitude, { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: /Confirm map pin/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith({
    id: 'ride', eventData: expect.objectContaining({ latitude: 0, longitude: 76.01 }),
  }));
});

it('saves a category change without overwriting the saved venue or visibility', async () => {
  const save = vi.fn().mockResolvedValue({});
  useUpdateEventMutation.mockReturnValue({ mutateAsync: save });
  open('/events/ride/edit');
  fireEvent.click(await screen.findByRole('button', { name: /Charity/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const { eventData } = save.mock.calls[0][0];
  expect(eventData.event_type).toBe('CHARITY');
  for (const field of [...Object.keys(kochi.location), 'visibility']) expect(eventData).not.toHaveProperty(field);
});
