import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventsApi } from '../../api';
import { useAuth } from '../../context/AuthContext';
import EventDetail from '../events/EventDetail';

vi.mock('../../context/AuthContext', () => ({ useAuth: vi.fn() }));

const upcoming = {
  id: 'breakfast', creator_id: 'host', title: 'Club breakfast', description: 'Meet the riding club.',
  event_type: 'MEETUP', visibility: 'PUBLIC', status: 'PUBLISHED', is_paid: false, registration_open: true,
  start_at: '2099-01-01T09:00:00Z', attendee_count: 1, rsvp_status: '', venue_changed_at: '2098-12-01T09:00:00Z',
  location: { location_name: 'Clubhouse', latitude: 9.93, longitude: 76.26 },
};
const rider = { id: 'rider' };

function openDetail(user) {
  useAuth.mockReturnValue({ user, loading: false, setShowAuthModal: vi.fn() });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={['/events/breakfast']}>
      <Routes><Route path="/events/:id" element={<EventDetail />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
}

afterEach(() => vi.restoreAllMocks());

describe('event registration lifecycle', () => {
  it.each([null, rider])('shows cancellation before travel information for viewer %j', async user => {
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue({ ...upcoming, status: 'CANCELLED' });
    openDetail(user);
    const status = await screen.findByRole('heading', { name: 'Event cancelled' });
    const location = screen.getByRole('heading', { name: 'Location' });
    expect(status.compareDocumentPosition(location) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: /join|registration closed/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Google Maps/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/before travelling/i)).not.toBeInTheDocument();
  });

  it('keeps a confirmed rider’s registration record visible after cancellation', async () => {
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue({ ...upcoming, status: 'CANCELLED', rsvp_status: 'GOING', is_joined: true });
    openDetail(rider);
    expect(await screen.findByText('You previously had a confirmed place.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'My free entry pass' })).not.toBeInTheDocument();
  });

  it.each([
    [null, 'Event has started'],
    ['2020-01-01T11:00:00Z', 'Event has ended'],
  ])('closes stale signup using the saved schedule with end %s', async (end_at, label) => {
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue({ ...upcoming, start_at: '2020-01-01T09:00:00Z', end_at });
    openDetail(rider);
    expect(await screen.findByRole('heading', { name: label })).toBeVisible();
    expect(screen.queryByRole('button', { name: /join event/i })).not.toBeInTheDocument();
  });

  it('refreshes after a registration is rejected when the organizer cancels between load and join', async () => {
    let event = upcoming;
    const detail = vi.spyOn(eventsApi, 'getEvent').mockImplementation(async () => event);
    const join = vi.spyOn(eventsApi, 'rsvp').mockImplementation(async () => {
      event = { ...upcoming, status: 'CANCELLED', registration_open: false };
      throw Object.assign(new Error('Event is not accepting registrations.'), { status: 422 });
    });
    openDetail(rider);
    const joinButton = await screen.findByRole('button', { name: 'Join Event (Free)' });
    await act(async () => fireEvent.click(joinButton));
    expect(await screen.findByRole('heading', { name: 'Event cancelled' })).toBeVisible();
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2));
    expect(join).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Join Event (Free)' })).not.toBeInTheDocument();
  });
});
