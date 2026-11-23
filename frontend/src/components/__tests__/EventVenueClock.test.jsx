import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { eventsApi, useUpdateEventMutation } from '../../api';
import CreateEventForm from '../events/CreateEventForm';
import EventDetail from '../events/EventDetail';

vi.mock('../../api', () => ({
  eventsApi: { getEvent: vi.fn(), resolveVenueSchedule: vi.fn() },
  useCreateEventMutation: () => ({}),
  useUpdateEventMutation: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({}) }));

const event = {
  id: 'breakfast', creator_id: 'owner', version: 7,
  title: 'Cross-border breakfast', description: 'Meet the riders before departure.',
  visibility: 'PRIVATE', status: 'PUBLISHED', event_type: 'MEETUP', attendee_count: 0,
  location: { location_name: 'Cafe', latitude: 27.71, longitude: 85.32 },
};
const start = '2099-05-05T18:22:00.123456Z';
const end = '2099-05-05T18:40:00.654321Z';
const at = (instant, venue_time) => ({ instant, venue_time });
const save = vi.fn();
let client;

function open(path = '/events/breakfast/edit') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/events/:id/edit" element={<CreateEventForm />} />
          <Route path="/events/:id" element={<EventDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  useUpdateEventMutation.mockReturnValue({ mutateAsync: save.mockResolvedValue({}) });
});
afterEach(() => { cleanup(); client?.clear(); });

it('projects Kolkata to a Kathmandu date after midnight and saves the original instants', async () => {
  let saved = {
    ...event, start_at: start, end_at: end, venue_time_zone: 'Asia/Kolkata',
    venue_start_at: '2099-05-05T23:52:00.123456+05:30', venue_end_at: '2099-05-06T00:10:00.654321+05:30',
  };
  const kathmanduStart = '2099-05-06T00:07:00.123456+05:45';
  const kathmanduEnd = '2099-05-06T00:25:00.654321+05:45';
  eventsApi.getEvent.mockImplementation(async () => saved);
  eventsApi.resolveVenueSchedule.mockResolvedValue({
    start: [at(start, kathmanduStart)], end: [at(end, kathmanduEnd)],
  });
  save.mockImplementation(async ({ eventData }) => {
    saved = { ...saved, ...eventData, venue_start_at: kathmanduStart, venue_end_at: kathmanduEnd };
    return saved;
  });
  const { container } = open();
  const zone = await screen.findByLabelText('Venue time zone');
  const startDate = () => container.querySelector('input[name="start_date"]');
  const startTime = () => screen.getByLabelText('Start Time *');
  expect(zone).toHaveValue('Asia/Kolkata');
  expect(startDate()).toHaveValue('2099-05-05');
  expect(startTime()).toHaveValue('23:52');
  fireEvent.change(zone, { target: { value: 'Asia/Kathmandu' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply venue time zone' }));
  await waitFor(() => expect(startDate()).toHaveValue('2099-05-06'));
  expect(startTime()).toHaveValue('00:07');
  const preview = screen.getByRole('region', { name: 'Venue schedule preview' });
  expect(preview).toHaveTextContent('Asia/Kathmandu, UTC+05:45');
  expect(eventsApi.resolveVenueSchedule).toHaveBeenCalledWith(
    { venue_time_zone: 'Asia/Kathmandu', start_instant: start, end_instant: end }, expect.any(AbortSignal),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  const attendeeSchedule = await screen.findByRole('region', { name: 'Event schedule' });
  const display = within(attendeeSchedule);
  expect(display.getByText('Start at venue')).toBeVisible();
  expect(display.getByText('End at venue')).toBeVisible();
  expect([...attendeeSchedule.querySelectorAll('time')].map(node => node.dateTime)).toContain(start);
  expect(attendeeSchedule).toHaveTextContent('Asia/Kathmandu, UTC+05:45');
  const payload = save.mock.calls[0][0].eventData;
  expect(payload).toMatchObject({ venue_time_zone: 'Asia/Kathmandu', expected_version: 7 });
  expect(payload).not.toHaveProperty('start_at');
  expect(payload).not.toHaveProperty('end_at');
});

it('requires a valid venue minute and the selected occurrence in a DST fold before saving', async () => {
  const later = '2099-11-01T06:30:00Z';
  eventsApi.getEvent.mockResolvedValue({
    ...event, venue_time_zone: 'America/New_York', start_at: '2099-03-08T06:00:00Z',
    venue_start_at: '2099-03-08T01:00:00-05:00',
  });
  eventsApi.resolveVenueSchedule
    .mockResolvedValueOnce({ start: [] })
    .mockResolvedValueOnce({
      start: [
        at('2099-11-01T05:30:00Z', '2099-11-01T01:30:00-04:00'),
        at(later, '2099-11-01T01:30:00-05:00'),
      ],
    });
  const { container } = open();
  const time = await screen.findByLabelText('Start Time *');
  fireEvent.change(time, { target: { value: '02:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review venue times' }));
  expect(await screen.findByText(/time is skipped on the venue clock/)).toBeVisible();
  expect(save).not.toHaveBeenCalled();
  expect(time).toHaveValue('02:30');
  fireEvent.change(container.querySelector('input[name="start_date"]'), { target: { value: '2099-11-01' } });
  fireEvent.change(time, { target: { value: '01:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  const standard = await screen.findByRole('radio', { name: /UTC-05:00/ });
  expect(standard).not.toBeChecked();
  expect(screen.getByRole('radio', { name: /UTC-04:00/ })).not.toBeChecked();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(standard);
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.calls[0][0].eventData).toMatchObject({ start_at: later, expected_version: 7 });
  expect(save.mock.calls[0][0].eventData).not.toHaveProperty('venue_time_zone');
});
