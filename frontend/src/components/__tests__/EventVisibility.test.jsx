import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, useCreateEventMutation, useUpdateEventMutation } from '../../api';
import { useAuth } from '../../context/AuthContext';
import CreateEventForm from '../events/CreateEventForm';
import EventDetail from '../events/EventDetail';

vi.mock('../../api', () => ({
  eventsApi: { getEvent: vi.fn(), resolveVenueSchedule: vi.fn(), cancelRsvp:vi.fn(), rsvp:vi.fn() },
  useCreateEventMutation: vi.fn(),
  useUpdateEventMutation: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../../hooks/useGeolocation', () => {
  const result = { location:null, placeName:null, retry:vi.fn() };
  return { useGeolocation: () => result };
});

const event = {
  id: 'club', creator_id: 'owner', title: 'Club night', description: 'Meet the new riders.',
  visibility: 'UNLISTED', status: 'PUBLISHED', event_type: 'MEETUP', attendee_count: 1,
  start_at: '2099-05-05T12:00:00Z', location: { location_name: 'Kochi', latitude: 10, longitude: 76 },
};

let currentClient;
function open(path, client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime:0 } } })) {
  currentClient = client;
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/events/create" element={<CreateEventForm />} />
      <Route path="/events/:id/edit" element={<CreateEventForm />} />
      <Route path="/events/:id" element={<EventDetail />} />
    </Routes>
  </MemoryRouter></QueryClientProvider>);
}

const create = vi.fn(), update = vi.fn(), signIn = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  // Audience and consent tests exercise the real form without loading a remote map or geocoder.
  window.L = {
    map: () => ({on:vi.fn(),setView:vi.fn(),remove:vi.fn()}),
    tileLayer: () => ({addTo:vi.fn()}),
    divIcon:vi.fn(),
    marker: () => ({on:vi.fn(),setLatLng:vi.fn(),addTo:vi.fn().mockReturnThis()}),
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ok:true,json:async()=>[]}));
  useAuth.mockReturnValue({ user: { id: 'owner' }, setShowAuthModal: signIn });
  useCreateEventMutation.mockReturnValue({ mutateAsync: create.mockResolvedValue({ id: event.id }) });
  useUpdateEventMutation.mockReturnValue({ mutateAsync: update.mockResolvedValue({}) });
  eventsApi.getEvent.mockResolvedValue(event);
  eventsApi.resolveVenueSchedule.mockImplementation(async ({ start_local }) => ({
    start: [{ instant: `${start_local}:00Z`, venue_time: `${start_local}:00Z` }],
  }));
});
afterEach(() => {
  cleanup();
  currentClient?.clear();
  delete window.L;
  vi.unstubAllGlobals();
});

it('creates an unlisted event with a link-only audience preview', async () => {
  const { container } = open('/events/create');
  const change = (control, value) => fireEvent.change(control, { target: { value } });
  change(screen.getByLabelText('Event visibility'), 'UNLISTED');
  expect(screen.getByText(/Anyone with the link/)).toBeVisible();
  change(screen.getByPlaceholderText(/Summer Tech/), event.title);
  change(screen.getByPlaceholderText(/What is this event/), event.description);
  fireEvent.click(screen.getByRole('button', { name: /Meetups/ }));
  change(container.querySelector('input[name="start_date"]'), '2099-05-05');
  change(screen.getByLabelText(/Start Time/), '12:00');
  change(screen.getByLabelText(/Venue Name/), event.location.location_name);
  change(screen.getByLabelText('Latitude'), '10');
  change(screen.getByLabelText('Longitude'), '76');
  fireEvent.click(screen.getByRole('button', { name: 'Publish Event' }));
  await waitFor(() => expect(create).toHaveBeenCalledOnce());
  expect(create.mock.calls[0][0].eventData.visibility).toBe('UNLISTED');
  expect(create.mock.calls[0][0].eventData).not.toHaveProperty('confirm_publication');
});

it.each(['PRIVATE', 'UNLISTED'])('requires fresh consent to publish a %s event', async visibility => {
  eventsApi.getEvent.mockResolvedValue({ ...event, visibility });
  open('/events/club/edit');
  const field = await screen.findByLabelText('Event visibility');
  const select = value => fireEvent.change(field, { target: { value } });
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(field.value).toBe(visibility);
  select('PUBLIC');
  submit();
  expect(screen.getByRole('alert')).toHaveTextContent(/Confirm/);
  expect(update).not.toHaveBeenCalled();
  const checkbox = () => screen.getByRole('checkbox', { name: /I confirm/ });
  fireEvent.click(checkbox());
  select(visibility);
  select('PUBLIC');
  expect(checkbox()).not.toBeChecked();
  fireEvent.click(checkbox());
  submit();
  await waitFor(() => expect(update).toHaveBeenCalledWith({
    id: event.id, eventData: expect.objectContaining({ visibility: 'PUBLIC', confirm_publication: true }),
  }));
});

it('shows private audience information without a link-sharing action', async () => {
  eventsApi.getEvent.mockResolvedValue({ ...event, visibility: 'PRIVATE' });
  open('/events/club');
  expect(await screen.findByRole('region', { name: 'Event visibility' })).toHaveTextContent('Private');
  expect(screen.queryByRole('button', { name: 'Copy event link' })).toBeNull();
});

it.each(['PUBLIC', 'UNLISTED'])('lets a guest view and copy a %s event link', async visibility => {
  eventsApi.getEvent.mockResolvedValue({ ...event, visibility });
  useAuth.mockReturnValue({ user: null, setShowAuthModal: signIn });
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  open('/events/club?tracking=discard');
  fireEvent.click(await screen.findByRole('button', { name: 'Copy event link' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/events/club`));
  fireEvent.click(screen.getByRole('button', { name: 'Sign in to join' }));
  expect(signIn).toHaveBeenCalledWith(true);
  expect(screen.queryByRole('button', { name: 'Edit Event' })).toBeNull();
});

it('withholds cached details while the server rechecks a direct link', async () => {
  const client = new QueryClient();
  client.setQueryData(['events', 'detail', event.id, 'owner'], event);
  let deny;
  eventsApi.getEvent.mockImplementationOnce(() => new Promise((_, reject) => { deny = reject; }));
  open('/events/club', client);
  expect(screen.queryByText(event.title)).toBeNull();
  await waitFor(() => expect(deny).toBeTypeOf('function'));
  deny(Object.assign(new Error('Unavailable'), { status: 404 }));
  expect(await screen.findByText('Event unavailable')).toBeVisible();
  expect(screen.queryByText(event.title)).toBeNull();
});

it('withholds the edit controls from another signed-in user with the link', async () => {
  useAuth.mockReturnValue({ user: { id: 'guest' } });
  open('/events/club/edit');
  expect(await screen.findByRole('alert')).toHaveTextContent('Only the organizer');
  expect(screen.queryByLabelText('Event visibility')).toBeNull();
});


it('keeps paid-event seats, refunds and recorded INR prices separate even for a joined attendee', async () => {
  useAuth.mockReturnValue({user:{id:'attendee'},setShowAuthModal:vi.fn()});
  eventsApi.getEvent.mockResolvedValue({...event,is_paid:true,is_joined:true,rsvp_status:'GOING',
    ticket_price:183.45,ticket_price_minor:18345,currency:'INR'});
  open('/events/club');
  const checkout=await screen.findByRole('button',{name:'Paid checkout and refunds unavailable'});
  expect(checkout).toBeDisabled();
  fireEvent.click(checkout);
  expect(eventsApi.cancelRsvp).not.toHaveBeenCalled();
  expect(eventsApi.rsvp).not.toHaveBeenCalled();
  expect(screen.getByText(/Ticket price ₹183.45/)).toBeVisible();
  expect(screen.queryByText(/ticket purchased/i)).toBeNull();
});
