import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { eventsApi, useCreateEventMutation, useUpdateEventMutation } from '../../api';
import { useAuth } from '../../context/AuthContext';
import CreateEventForm from '../events/CreateEventForm';
import EventDetail from '../events/EventDetail';

vi.mock('../../api', () => ({
  eventsApi: { getEvent: vi.fn(), rsvp: vi.fn(), cancelRsvp: vi.fn() },
  useCreateEventMutation: vi.fn(),
  useUpdateEventMutation: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({}) }));

const meetup = {
  id: 'meetup', title: 'Breakfast ride', description: 'Coffee at the clubhouse.',
  creator_id: 'owner', visibility: 'PUBLIC', status: 'PUBLISHED', event_type: 'MEETUP',
  start_at: '2099-05-05T12:00:00Z', capacity: 2, attendee_count: 2,
  location: { location_name: 'Club cafe', latitude: 10, longitude: 76 },
};
const save = vi.fn();

function open(path = '/events/meetup/edit') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/events/:id/edit" element={<CreateEventForm />} />
      <Route path="/events/:id" element={<EventDetail />} />
    </Routes>
  </MemoryRouter></QueryClientProvider>);
  return { ...view, client };
}

beforeEach(() => {
  vi.resetAllMocks();
  useAuth.mockReturnValue({ user: { id: 'owner' } });
  useCreateEventMutation.mockReturnValue({});
  useUpdateEventMutation.mockReturnValue({ mutateAsync: save.mockResolvedValue({}) });
  eventsApi.getEvent.mockResolvedValue(meetup);
});
afterEach(cleanup);

it.each([
  ['clear the field', '', { capacity: null }],
  ['use the unlimited action', null, { capacity: null }],
  ['raise a limit', '12', { capacity: 12 }],
  ['retain the current limit', '2', {}],
])('%s when saving a previously full event', async (_description, value, expected) => {
  open();
  const input = await screen.findByLabelText('Maximum Capacity');
  expect(input).toHaveValue('2');
  if (value === null) fireEvent.click(screen.getByRole('button', { name: 'Set unlimited capacity' }));
  else fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  const { eventData } = save.mock.calls[0][0];
  if ('capacity' in expected) expect(eventData.capacity).toBe(expected.capacity);
  else expect(eventData).not.toHaveProperty('capacity');
});

it('keeps an existing unlimited event unlimited across unrelated edits', async () => {
  eventsApi.getEvent.mockResolvedValue({ ...meetup, capacity: null });
  open();
  expect(await screen.findByLabelText('Maximum Capacity')).toHaveValue('');
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0].eventData).not.toHaveProperty('capacity');
});

it('rejects incomplete, out-of-range and fractional limits without clearing the saved limit', async () => {
  open();
  const field = await screen.findByLabelText('Maximum Capacity');
  for (const value of ['-', '-1', '0', '1.5', '2147483648']) {
    fireEvent.change(field, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/whole number/);
  }
  expect(save).not.toHaveBeenCalled();
});

it('shows a concurrent registration rejection at the capacity field', async () => {
  const error = 'Capacity cannot be lower than confirmed attendance.';
  save.mockRejectedValue(Object.assign(new Error(error), { field: 'capacity' }));
  open();
  const input = await screen.findByLabelText('Maximum Capacity');
  fireEvent.change(input, { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(error);
  expect(input).toHaveValue('3');
  expect(input).toHaveAccessibleDescription(/confirmed attendance/);
});

it('a waitlisted rider reopens the event and sees their confirmed place and the new unlimited capacity', async () => {
  useAuth.mockReturnValue({ user: { id: 'rider' } });
  eventsApi.getEvent.mockResolvedValue({ ...meetup, is_joined: false, rsvp_status: 'WAITLISTED' });
  const first = open('/events/meetup');
  expect(await screen.findByRole('button', { name: 'Leave waitlist' })).toBeEnabled();
  expect(screen.getByText('You are on the waitlist.')).toBeVisible();
  first.unmount();

  eventsApi.getEvent.mockResolvedValue({ ...meetup, capacity: null, attendee_count: 3, is_joined: true, rsvp_status: 'GOING' });
  open('/events/meetup');
  expect(await screen.findByText('Unlimited')).toBeVisible();
  expect(screen.getByRole('button', { name: /Joined.*Leave/ })).toBeEnabled();
  expect(screen.queryByText(/waitlist|spots left/i)).toBeNull();
});

it('joins a full free event waitlist, restores it on refresh and lets the rider leave', async () => {
  let status = '';
  useAuth.mockReturnValue({ user: { id: 'rider' } });
  eventsApi.getEvent.mockImplementation(async () => ({
    ...meetup, registration_open: true, waitlist_available: true, rsvp_status: status, is_joined: false,
  }));
  eventsApi.rsvp.mockImplementation(async () => ({ status: (status = 'WAITLISTED') }));
  eventsApi.cancelRsvp.mockImplementation(async () => { status = 'CANCELLED'; return {}; });

  const first = open('/events/meetup');
  fireEvent.click(await screen.findByRole('button', { name: 'Join waitlist' }));
  expect(await screen.findByRole('button', { name: 'Leave waitlist' })).toBeEnabled();
  expect(screen.getByRole('status')).toHaveTextContent('You are on the waitlist.');
  expect(eventsApi.rsvp).toHaveBeenCalledOnce();
  expect(screen.queryByText('Your place is confirmed.')).toBeNull();
  first.unmount();

  open('/events/meetup');
  fireEvent.click(await screen.findByRole('button', { name: 'Leave waitlist' }));
  expect(await screen.findByText('Your registration was cancelled.')).toBeVisible();
  expect(eventsApi.cancelRsvp).toHaveBeenCalledWith('meetup');
});

it('announces a confirmed promotion while the event page stays open', async () => {
  useAuth.mockReturnValue({ user: { id: 'rider' } });
  eventsApi.getEvent.mockResolvedValue({ ...meetup, rsvp_status: 'WAITLISTED', is_joined: false });
  const view = open('/events/meetup');
  expect(await screen.findByRole('button', { name: 'Leave waitlist' })).toBeEnabled();
  eventsApi.getEvent.mockResolvedValue({ ...meetup, rsvp_status: 'GOING', is_joined: true });
  await act(async () => view.client.refetchQueries({ queryKey: ['events', 'detail', 'meetup', 'rider'] }));
  expect(await screen.findByText('A place opened. Your registration is confirmed.')).toBeVisible();
  expect(screen.getByRole('button', { name: /Joined.*Leave/ })).toBeEnabled();
  expect(eventsApi.rsvp).not.toHaveBeenCalled();
});

it.each([
  [{ waitlist_available: false }, 'Event is full', 'This event is full and its waitlist is unavailable.'],
  [{ registration_open: false }, 'Registration closed', null],
  [{ status: 'CANCELLED', registration_open: true, waitlist_available: true }, 'Event cancelled', null],
  [{ rsvp_status: 'REJECTED', is_joined: true }, 'Waitlist request declined', 'The organizer declined your waitlist request.'],
])('honors disabled and rejected states from the server', async (overrides, label, message) => {
  useAuth.mockReturnValue({ user: { id: 'rider' } });
  eventsApi.getEvent.mockResolvedValue({ ...meetup, registration_open: true, waitlist_available: true, ...overrides });
  open('/events/meetup');
  expect(await screen.findByRole('button', { name: label })).toBeDisabled();
  if (message) expect(screen.getByText(message, { exact: false })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Join waitlist' })).toBeNull();
  expect(eventsApi.rsvp).not.toHaveBeenCalled();
  expect(eventsApi.cancelRsvp).not.toHaveBeenCalled();
});

it('requires sign-in before sending a waitlist request and never confirms an ambiguous response', async () => {
  const openSignIn = vi.fn();
  useAuth.mockReturnValue({ user: null, setShowAuthModal: openSignIn });
  const guest = open('/events/meetup');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join waitlist' }));
  expect(openSignIn).toHaveBeenCalledWith(true);
  expect(eventsApi.rsvp).not.toHaveBeenCalled();
  guest.unmount();

  useAuth.mockReturnValue({ user: { id: 'rider' } });
  eventsApi.rsvp.mockResolvedValue({});
  open('/events/meetup');
  fireEvent.click(await screen.findByRole('button', { name: 'Join waitlist' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('RSVP status could not be confirmed');
  expect(screen.queryByText('Your place is confirmed.')).toBeNull();
});


it('confirms leaving a private waitlist even after the venue is no longer visible', async () => {
  useAuth.mockReturnValue({ user: { id: 'rider' } });
  eventsApi.getEvent.mockResolvedValueOnce({ ...meetup, visibility: 'PRIVATE', rsvp_status: 'WAITLISTED' })
    .mockRejectedValue(Object.assign(new Error('Unavailable'), { status: 404 }));
  eventsApi.cancelRsvp.mockResolvedValue({ status: 'CANCELLED' });
  open('/events/meetup');
  fireEvent.click(await screen.findByRole('button', { name: 'Leave waitlist' }));
  expect(await screen.findByText('Event unavailable')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('Your registration was cancelled.');
  expect(screen.queryByText('Club cafe')).toBeNull();
});
