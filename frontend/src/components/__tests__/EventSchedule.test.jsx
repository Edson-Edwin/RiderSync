import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import CreateEventForm from '../events/CreateEventForm';
import { eventSchedule, localScheduleFields } from '../events/eventSchedule';
import { eventsApi, useUpdateEventMutation } from '../../api';

vi.mock('../../api', () => ({
  eventsApi: { getEvent: vi.fn() },
  useCreateEventMutation: () => ({}),
  useUpdateEventMutation: vi.fn(),
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' } }) }));
vi.mock('../../hooks/useGeolocation', () => ({ useGeolocation: () => ({}) }));

const now = Date.parse('2030-05-15T00:00:00Z');
const upcoming = { status: 'PUBLISHED', start_at: '2030-05-16T12:01:02.123456Z', end_at: '2030-05-16T12:01:34.567890Z' };
const past = { start_at: '2030-05-13T12:00:00Z', end_at: '2030-05-13T18:00:00Z' };
const form = (start, end) => {
  const from = localScheduleFields(start), to = localScheduleFields(end);
  return { start_date: from.date, start_time: from.time, end_date: to.date, end_time: to.time };
};
function openEditor() {
  eventsApi.getEvent.mockResolvedValue({ ...upcoming, id: 'meet', creator_id: 'owner', title: 'Club breakfast', description: 'A Sunday club breakfast.',
    event_type: 'MEETUP', visibility: 'PRIVATE', location: { location_name: 'Club cafe', latitude: 10, longitude: 76 } });
  render(<MemoryRouter initialEntries={['/events/meet/edit']}><Routes>
    <Route path="/events/:id/edit" element={<CreateEventForm />} />
    <Route path="/events/:id" element={<p>Saved</p>} />
  </Routes></MemoryRouter>);
}
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('preserves seconds, fractions and both occurrences of a repeated local minute on unrelated edits', () => {
  vi.stubEnv('TZ', 'America/New_York');
  const repeated = { status: 'PUBLISHED', start_at: '2030-11-03T01:30:39.123456-04:00', end_at: '2030-11-03T01:30:40.654321-05:00' };
  for (const saved of [upcoming, repeated]) {
    expect(eventSchedule(form(saved.start_at, saved.end_at), true, saved, now)).toEqual({ errors: {}, changes: {} });
    expect(eventSchedule(form(saved.start_at), false, saved, now)).toEqual({ errors: {}, changes: { end_at: null } });
  }
});

it('saves an India local midnight on the preceding UTC day', () => {
  vi.stubEnv('TZ', 'Asia/Kolkata');
  const result = eventSchedule({ start_date: '2030-05-16', start_time: '00:05' }, false, null, now);
  expect(result).toEqual({ changes: { start_at: '2030-05-15T18:35:00.000Z' }, errors: {} });
});

it('rejects a nonexistent daylight saving time and an impossible day', () => {
  vi.stubEnv('TZ', 'America/New_York');
  for (const [date, time] of [['2030-03-10', '02:30'], ['2030-02-30', '09:30']]) {
    const result = eventSchedule({ start_date: date, start_time: time }, false, null, 0);
    expect(result.errors.start_at).toMatch(/valid local start/);
  }
});

it('compares an edited field with the exact saved instant and requires end strictly after start', () => {
  const inputs = form(upcoming.start_at, upcoming.end_at);
  // Both instants display the same minute, while the saved end is later.
  expect(eventSchedule(inputs, true, upcoming, now).errors).toEqual({});
  expect(eventSchedule(inputs, true, null, now).errors.end_at).toMatch(/after the start/);
  const saved = { ...upcoming, start_at: '2030-05-16T11:00:00Z', end_at: '2030-05-16T17:30:00.000123+05:30' };
  const edits = form('2030-05-16T12:00:00Z', saved.end_at);
  expect(eventSchedule(edits, true, saved, now)).toEqual({
    errors: {}, changes: { start_at: '2030-05-16T12:00:00.000Z' },
  });
});

it('enforces the lifecycle using the existing event, including a published event whose start has passed', () => {
  const future = '2030-05-20T12:00:00Z';
  const historical = form(past.start_at, past.end_at);
  for (const status of ['DRAFT', 'PUBLISHED']) {
    expect(eventSchedule(historical, true, { ...upcoming, status }, now).errors.start_at).toMatch(/future/);
  }
  for (const status of ['PUBLISHED', 'ONGOING']) {
    const saved = { ...past, status };
    expect(eventSchedule(form(future), false, saved, now).errors.start_at).toMatch(/fixed/);
    expect(eventSchedule(form(past.start_at, future), true, saved, now).errors).toEqual({});
  }
  expect(eventSchedule(historical, true, { ...upcoming, status: 'COMPLETED' }, now).errors).toEqual({});
  expect(eventSchedule(form(future), false, { ...past, status: 'COMPLETED' }, now).errors.start_at).toMatch(/past/);
  expect(eventSchedule(form(past.start_at), false, { ...past, status: 'CANCELLED' }, now).errors.end_at).toMatch(/fixed/);
});

it('shows the server’s scheduling error at the time field and retains the organizer’s input', async () => {
  const save = vi.fn().mockRejectedValue(Object.assign(new Error('The event has already started.'), { field: 'start_at' }));
  useUpdateEventMutation.mockReturnValue({ mutateAsync: save });
  openEditor();
  const input = await screen.findByLabelText(/Start Time/);
  const before = input.value;
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The event has already started.');
  expect(input).toHaveAccessibleDescription('The event has already started.');
  expect(input.value).toBe(before);
  expect(save.mock.calls[0][0].eventData).not.toHaveProperty('start_at');
  expect(save.mock.calls[0][0].eventData).not.toHaveProperty('end_at');
});

it('can recover an edit if the event starts while the form is open', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const save = vi.fn().mockResolvedValue({});
  useUpdateEventMutation.mockReturnValue({ mutateAsync: save });
  openEditor();
  const start = await screen.findByLabelText(/Start Time/);
  const original = start.value;
  fireEvent.change(start, { target: { value: original === '00:00' ? '01:00' : '00:00' } });
  clock.mockReturnValue(Date.parse(upcoming.start_at) + 1000);
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(start).toBeDisabled();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Restore saved start time' }));
  expect(start.value).toBe(original);
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(await screen.findByText('Saved')).toBeVisible();
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][0].eventData).not.toHaveProperty('start_at');
});
