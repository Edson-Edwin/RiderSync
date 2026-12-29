import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { eventsApi } from '../../api';
import EventsFeed from './EventsFeed';

vi.mock('./EventMap', () => ({ default: () => null }));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'rider-one' }, loading: false }),
}));
vi.mock('../../hooks/useGeolocation', () => ({
  useGeolocation: () => ({ location: null, isDenied: true }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderFeed() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  vi.spyOn(eventsApi, 'getVenueChanges').mockResolvedValue([]);
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <EventsFeed />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return client;
}

const event = {
  id: 'fixture',
  title: 'Club meetup',
  event_type: 'MEETUP',
  start_at: '2030-01-01T10:00:00Z',
  attendee_count: 2,
  is_bookmarked: false,
};

it('resets pagination when selecting a category and sends no category for All Events', async () => {
  const discover = vi
    .spyOn(eventsApi, 'discover')
    .mockImplementation(async (params) => ({
      data: [
        {
          ...event,
          title: `${params.category || 'All'} page ${params.page + 1}`,
        },
      ],
      total: 30,
    }));
  renderFeed();
  await screen.findByRole('heading', { name: 'All page 1' });
  fireEvent.click(screen.getByLabelText('Next page'));
  await screen.findByRole('heading', { name: 'All page 2' });
  fireEvent.click(screen.getByRole('button', { name: /Meetups/ }));
  await screen.findByRole('heading', { name: 'MEETUP page 1' });
  fireEvent.click(screen.getByRole('button', { name: /All Events/ }));
  await screen.findByRole('heading', { name: 'All page 1' });
  const calls = discover.mock.calls.map(([params]) => params);
  expect(
    calls.find((params) => params.category === 'MEETUP' && params.page > 0),
  ).toBeUndefined();
  expect(calls.at(-1)).not.toHaveProperty('category');
});

it('updates bookmarks only in lists belonging to the initiating rider', async () => {
  vi.spyOn(eventsApi, 'discover').mockResolvedValue({
    data: [event],
    total: 1,
  });
  vi.spyOn(eventsApi, 'bookmark').mockResolvedValue({});
  const client = renderFeed();
  const otherList = ['events', 'list', 'rider-two', { limit: 20 }];
  client.setQueryData(otherList, { data: [event], total: 1 });
  fireEvent.click(
    await screen.findByRole('button', { name: 'Bookmark event' }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Remove bookmark' }),
    ).toBeEnabled(),
  );
  expect(client.getQueryData(otherList).data[0].is_bookmarked).toBe(false);
});

it('recovers the same listing after a failed discovery request', async () => {
  const discover = vi
    .spyOn(eventsApi, 'discover')
    .mockRejectedValueOnce(new Error('Discovery timed out'))
    .mockResolvedValueOnce({ data: [event], total: 1 });
  renderFeed();
  await screen.findByText('Discovery timed out');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('heading', { name: event.title });
  expect(discover.mock.calls[0][0]).toEqual(discover.mock.calls[1][0]);
  expect(screen.queryByText('Discovery timed out')).not.toBeInTheDocument();
});
