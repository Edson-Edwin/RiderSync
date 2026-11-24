import { expect, it } from 'vitest';
import { nextScheduledDeparture, rideScheduleLabel, rideScheduleState } from './rideTiming';

const planned = { status: 'PLANNED', departure_mode: 'SCHEDULED', scheduled_at: '2030-01-16T00:05:00+05:30' };
const due = Date.parse('2030-01-15T18:35:00Z');

it('uses the departure instant across timezones and marks exact deadlines overdue without starting a ride', () => {
  expect(rideScheduleState(planned, due - 1)).toBe('UPCOMING');
  expect(rideScheduleState({ ...planned, scheduled_at: '2030-01-15T10:35:00-08:00' }, due)).toBe('OVERDUE');
  expect(rideScheduleState(planned, due)).toBe('OVERDUE');
  expect(rideScheduleLabel('OVERDUE')).toBe('Overdue · not started');
  expect(planned.status).toBe('PLANNED');
});

it('keeps active rides active across midnight and respects terminal status regardless of date', () => {
  expect(rideScheduleState({ ...planned, status: 'ACTIVE', schedule_state: 'OVERDUE' }, due + 86400000)).toBe('ACTIVE');
  expect(rideScheduleState({ ...planned, status: 'COMPLETED' }, due - 100)).toBe('COMPLETED');
  expect(rideScheduleState({ ...planned, status: 'CANCELLED' }, due)).toBe('CANCELLED');
});

it('distinguishes immediate, unscheduled and overdue, and prefers the server classification over a skewed clock', () => {
  expect(rideScheduleState({ status: 'PUBLISHED', departure_mode: 'IMMEDIATE' }, due)).toBe('IMMEDIATE');
  expect(rideScheduleState({ status: 'PUBLISHED' }, due)).toBe('UNSCHEDULED');
  expect(rideScheduleState({ ...planned, schedule_state: 'UPCOMING' }, due + 300000)).toBe('UPCOMING');
  expect(rideScheduleState({ ...planned, schedule_state: 'OVERDUE' }, due - 300000)).toBe('OVERDUE');
});

it('refreshes at the first future departure on the loaded page only', () => {
  expect(nextScheduledDeparture([
    { ...planned, status: 'ACTIVE' },
    { ...planned, schedule_state: 'OVERDUE' },
    planned,
    { ...planned, scheduled_at: '2030-01-16T00:10:00+05:30' },
  ], due - 10)).toBe(due);
  expect(nextScheduledDeparture([planned], due)).toBe(Infinity);
});
