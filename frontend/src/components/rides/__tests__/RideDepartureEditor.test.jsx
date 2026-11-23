import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import RideDepartureEditor from '../RideDepartureEditor';
import { rideUpdatesApi } from '../../../rideUpdatesApi';
import { initialRideDeparture, rideDeparture } from '../rideDeparture';

vi.mock('../../../rideUpdatesApi', () => ({ rideUpdatesApi: { reschedule: vi.fn() } }));

const ride = { id: 'overdue', status: 'PLANNED', updated_at: '2029-06-01T09:16:00.715328Z' };
beforeEach(() => vi.resetAllMocks());

function mount(initial = ride, available = true) {
  const client = new QueryClient();
  const props = next => <QueryClientProvider client={client}>
    <RideDepartureEditor ride={next} userId="owner" available={available} />
  </QueryClientProvider>;
  const rendered = render(props(initial));
  return { client, setRide: next => rendered.rerender(props(next)) };
}

it('sends only the confirmed future departure and exact reviewed ride revision', async () => {
  const schedule = rideDeparture(initialRideDeparture()).scheduled_at;
  const response = { ...ride, scheduled_at: schedule, schedule_state: 'UPCOMING' };
  rideUpdatesApi.reschedule.mockResolvedValue(response);
  const { client } = mount();
  fireEvent.click(screen.getByRole('button', { name: 'Reschedule ride' }));
  expect(screen.getByRole('dialog', { name: 'Reschedule departure' })).toBeInTheDocument();
  expect(rideUpdatesApi.reschedule).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Save new departure' }));
  expect(await screen.findByText(/Departure rescheduled/)).toBeVisible();
  expect(rideUpdatesApi.reschedule).toHaveBeenCalledWith('overdue', ride.updated_at, schedule);
  expect(client.getQueryData(['rides', 'detail', 'owner', 'overdue'])).toEqual(response);
});

it('blocks a stale revision and leaves the old ride unchanged', () => {
  const { setRide } = mount();
  fireEvent.click(screen.getByRole('button', { name: 'Reschedule ride' }));
  setRide({ ...ride, updated_at: '2029-06-01T09:18:00.432179Z' });
  expect(screen.getByRole('alert')).toHaveTextContent('The ride changed.');
  expect(screen.getByRole('button', { name: 'Save new departure' })).toBeDisabled();
  expect(rideUpdatesApi.reschedule).not.toHaveBeenCalled();
});
