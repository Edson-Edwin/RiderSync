import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { eventsApi } from '../../api';
import { useAuth } from '../../context/AuthContext';
import CreateEventForm from './CreateEventForm';
import EventDetail from './EventDetail';
import EventsFeed from './EventsFeed';
import MyHostedEvents from './MyHostedEvents';
import { HOSTED_EVENTS_PATH } from './hostedEventNavigation';

vi.mock('./EventMap', () => ({ default: () => null }));
vi.mock('../../context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../../hooks/useGeolocation', () => ({
  useGeolocation: () => ({ location: null, isDenied: true, status: 'denied' }),
}));

const owner = { id: 'organizer-one' };
const breakfast = {
  id: 'breakfast', creator_id: owner.id, title: 'Club breakfast',
  description: 'Meet the riders for breakfast.', event_type: 'MEETUP',
  visibility: 'PRIVATE', status: 'PUBLISHED', attendee_count: 0,
  start_at: '2099-05-05T12:00:00Z',
  location: { location_name: 'Cafe', city: 'Kochi', latitude: 10, longitude: 76 },
};
const coffee = { ...breakfast, id: 'coffee', title: 'Coffee ride', visibility: 'UNLISTED' };
const meetup = { ...breakfast, id: 'meetup', title: 'Public meetup', visibility: 'PUBLIC' };
const page = (events, has_more = false) => ({ events, has_more });

let client;
function TestRoutes({ path }) {
  const { user } = useAuth();
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/events" element={<EventsFeed />} />
          <Route path={HOSTED_EVENTS_PATH} element={<MyHostedEvents userId={user?.id} />} />
          <Route path="/events/:id" element={<EventDetail />} />
          <Route path="/events/:id/edit" element={<CreateEventForm />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  useAuth.mockReturnValue({ user: owner, loading: false });
  vi.spyOn(eventsApi, 'discover').mockResolvedValue({ data: [], total: 0 });
  vi.spyOn(eventsApi, 'getVenueChanges').mockResolvedValue([]);
  window.L = {
    map: () => ({ on: vi.fn(), setView: vi.fn(), remove: vi.fn() }),
    tileLayer: () => ({ addTo: vi.fn() }),
    divIcon: vi.fn(),
    marker: () => ({ on: vi.fn(), setLatLng: vi.fn(), addTo: vi.fn().mockReturnThis() }),
  };
});

afterEach(() => {
  cleanup();
  client.clear();
  delete window.L;
  vi.restoreAllMocks();
});

it('finds a private event from Events, edits it, and reloads the hosted page it came from', async () => {
  let event = breakfast;
  const fetchHosted = vi.spyOn(eventsApi, 'listHosted').mockImplementation(async offset =>
    offset === 0 ? page([coffee, meetup], true) : page([event]));
  vi.spyOn(eventsApi, 'getEvent').mockImplementation(async () => event);
  const updateEvent = vi.spyOn(eventsApi, 'updateEvent').mockImplementation(async (_id, changes) => {
    event = { ...event, title: changes.title };
    return event;
  });
  const firstSession = render(<TestRoutes path="/events" />);
  expect(fetchHosted).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: 'My hosted events' }));
  const coffeeLink = await screen.findByRole('link', { name: coffee.title });
  expect(within(coffeeLink.closest('li')).getByText('Unlisted')).toBeVisible();
  expect(within(screen.getByRole('link', { name: meetup.title }).closest('li')).getByText('Public')).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Next events' }));
  const privateLink = await screen.findByRole('link', { name: breakfast.title });
  expect(privateLink).toHaveAttribute('href', '/events/breakfast');
  expect(within(privateLink.closest('li')).getByText('Private')).toBeVisible();
  fireEvent.click(privateLink);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Event' }));
  fireEvent.change(await screen.findByLabelText(/Event Title/), { target: { value: 'Breakfast at sunrise' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  const back = await screen.findByRole('link', { name: 'Back to my hosted events' });
  expect(updateEvent).toHaveBeenCalledWith('breakfast', expect.objectContaining({ title: 'Breakfast at sunrise' }));
  expect(back).toHaveAttribute('href', `${HOSTED_EVENTS_PATH}?offset=30`);
  fireEvent.click(back);
  expect(await screen.findByRole('link', { name: 'Breakfast at sunrise' })).toBeVisible();
  expect(fetchHosted.mock.calls.map(([offset]) => offset)).toEqual([0, 30, 30]);

  firstSession.unmount();
  client.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<TestRoutes path="/events" />);
  fireEvent.click(screen.getByRole('link', { name: 'My hosted events' }));
  fireEvent.click(await screen.findByRole('link', { name: 'Next events' }));
  fireEvent.click(await screen.findByRole('link', { name: 'Breakfast at sunrise' }));
  expect(await screen.findByRole('heading', { name: 'Breakfast at sunrise' })).toBeVisible();
});

it('shows the signed-in organizer’s empty list after an account change and retries a failed request', async () => {
  const fetchHosted = vi.spyOn(eventsApi, 'listHosted')
    .mockResolvedValueOnce(page([breakfast]))
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce(page([]));
  const view = render(<TestRoutes path={HOSTED_EVENTS_PATH} />);
  expect(await screen.findByRole('link', { name: breakfast.title })).toBeVisible();
  useAuth.mockReturnValue({ user: { id: 'organizer-two' }, loading: false });
  view.rerender(<TestRoutes path={HOSTED_EVENTS_PATH} />);
  expect(screen.queryByRole('link', { name: breakfast.title })).toBeNull();
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load your hosted events.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('You haven’t hosted any events yet.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Create an event' })).toHaveAttribute('href', '/events/create');
  expect(fetchHosted).toHaveBeenCalledTimes(3);
});

it('keeps hosted events out of the guest Events feed', () => {
  useAuth.mockReturnValue({ user: null, loading: false });
  const fetchHosted = vi.spyOn(eventsApi, 'listHosted');
  render(<TestRoutes path="/events" />);
  expect(screen.getByRole('heading', { name: 'Discover Events' })).toBeVisible();
  expect(screen.queryByRole('link', { name: 'My hosted events' })).toBeNull();
  expect(fetchHosted).not.toHaveBeenCalled();
});
