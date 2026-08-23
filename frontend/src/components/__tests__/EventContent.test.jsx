import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import CreateEventForm from '../events/CreateEventForm';
import { eventsApi, useCreateEventMutation, useUpdateEventMutation } from '../../api';

vi.mock('../../api', () => ({
  eventsApi: { getEvent: vi.fn() }, useCreateEventMutation: vi.fn(), useUpdateEventMutation: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'organizer' } }) }));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({}) }));

const event = {
  id: 'meetup', creator_id: 'organizer', title: 'Club breakfast', description: 'Eat before the ride.',
  visibility: 'PUBLIC', status: 'PUBLISHED', event_type: 'MEETUP', start_at: '2099-05-05T12:00:00Z',
  location: { location_name: 'Club cafe', latitude: 10, longitude: 76 },
};
const create = vi.fn(), update = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  eventsApi.getEvent.mockResolvedValue(event);
  useCreateEventMutation.mockReturnValue({ mutateAsync: create.mockResolvedValue(event) });
  useUpdateEventMutation.mockReturnValue({ mutateAsync: update.mockResolvedValue(event) });
});
afterEach(cleanup);

const change = (element, value) => fireEvent.change(element, { target: { value } });

async function openEditor(edit) {
  const { container } = render(<MemoryRouter initialEntries={[edit ? '/events/meetup/edit' : '/events/create']}>
    <Routes>
      <Route path="/events/create" element={<CreateEventForm />} />
      <Route path="/events/:id/edit" element={<CreateEventForm />} />
      <Route path="/events/:id" element={<h1>Saved event</h1>} />
    </Routes>
  </MemoryRouter>);
  const title = await screen.findByLabelText(/Event Title/);
  if (!edit) {
    fireEvent.click(screen.getByRole('button', { name: /Meetups/ }));
    change(container.querySelector('input[name="start_date"]'), '2099-05-05');
    change(screen.getByLabelText(/Start Time/), '12:00');
  }
  return {
    title, description: screen.getByLabelText(/Description/), venue: screen.getByLabelText(/Venue Name/),
    latitude: screen.getByLabelText('Latitude'), longitude: screen.getByLabelText('Longitude'),
    save: () => fireEvent.click(screen.getByRole('button', { name: edit ? 'Save Changes' : 'Publish Event' })),
  };
}

it.each([false, true])('validates the normalized content and pin, then saves both zero coordinates (edit=%s)', async edit => {
  const f = await openEditor(edit);
  change(f.title, ' \u0085  ');
  change(f.description, '  \u00a0        ');
  change(f.venue, ' \u2003 ');
  change(f.latitude, '');
  change(f.longitude, '181');
  f.save();
  for (const input of [f.title, f.description, f.venue, f.latitude, f.longitude]) {
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription();
  }
  expect(create).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();

  change(f.title, ' 🏍🏍 ');
  change(f.description, ' '.repeat(20) + '🏍'.repeat(9));
  change(f.venue, 'x'.repeat(256));
  f.save();
  for (const input of [f.title, f.description, f.venue]) expect(input).toHaveAttribute('aria-invalid', 'true');
  change(f.title, '🏍'.repeat(201));
  f.save();
  expect(f.title).toHaveAccessibleDescription(/200/);

  const title = '🏍'.repeat(200), description = '🏍'.repeat(10), venue = '🏍'.repeat(255);
  change(f.title, '\u0085' + title + '  ');
  change(f.description, '  ' + description + '\u2003');
  change(f.venue, '  ' + venue + ' ');
  change(f.latitude, '0');
  change(f.longitude, '0');
  if (edit) fireEvent.click(screen.getByRole('button', { name: /Confirm map pin/ }));
  f.save();
  const mutation = edit ? update : create;
  await waitFor(() => expect(mutation).toHaveBeenCalledOnce());
  expect(mutation.mock.calls[0][0].eventData).toMatchObject({
    title, description, location_name: venue, latitude: 0, longitude: 0,
  });
});

it.each([
  ['title', 'title'], ['description', 'description'], ['location_name', 'venue'],
  ['latitude', 'latitude'], ['longitude', 'longitude'],
])('presents the server error for %s beside its input and keeps the unsaved title', async (field, control) => {
  update.mockRejectedValue(Object.assign(new Error('Check the supplied value.'), { field }));
  const f = await openEditor(true);
  change(f.title, '  Updated meetup  ');
  f.save();
  await waitFor(() => expect(f[control]).toHaveAccessibleDescription('Check the supplied value.'));
  expect(f.title).toHaveValue('  Updated meetup  ');
});

it('lets the organizer repair an event with no location record', async () => {
  eventsApi.getEvent.mockResolvedValue({ ...event, location: null });
  const f = await openEditor(true);
  f.save();
  expect(f.venue).toHaveAttribute('aria-invalid', 'true');
  expect(f.latitude).toHaveAttribute('aria-invalid', 'true');
  expect(f.longitude).toHaveAttribute('aria-invalid', 'true');
  expect(update).not.toHaveBeenCalled();
  change(f.venue, '  Club cafe  ');
  change(f.latitude, '0');
  change(f.longitude, '76');
  fireEvent.click(screen.getByRole('button', { name: /Confirm map pin/ }));
  f.save();
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][0].eventData).toMatchObject({ location_name: 'Club cafe', latitude: 0, longitude: 76 });
});

it('ignores venue padding changes when editing an older event', async () => {
  eventsApi.getEvent.mockResolvedValue({ ...event, location: { ...event.location, location_name: ' Club cafe  ' } });
  const f = await openEditor(true);
  change(f.venue, ' Club cafe ');
  change(f.title, 'Breakfast ride');
  expect(screen.queryByRole('region', { name: 'Updated venue preview' })).toBeNull();
  f.save();
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][0].eventData).not.toHaveProperty('location_name');
});
