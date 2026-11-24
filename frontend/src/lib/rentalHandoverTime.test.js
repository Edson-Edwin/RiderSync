import { expect, it } from 'vitest';
import { formatHandoverInstant, formatRecordedHandover, handoverHoursError, handoverInstant, handoverWallTime } from './rentalHandoverTime';

it('uses the motorcycle clock for early pickup regardless of the viewer zone', () => {
  expect(handoverInstant('2026-12-07', '07:00', 'Asia/Kolkata')).toBe('2026-12-07T01:30:00.000Z');
  expect(handoverWallTime('2026-12-06T19:00:00Z', 'Asia/Kolkata'))
    .toEqual({ date: '2026-12-07', time: '00:30', day: 'MONDAY' });
  expect(formatHandoverInstant('2026-12-07T01:30:00Z', 'Asia/Kolkata')).toContain('Asia/Kolkata');
});

it('rejects ambiguous and missing clock times without adjusting the appointment', () => {
  expect(handoverInstant('2026-03-08', '02:30', 'America/New_York')).toBe('');
  expect(handoverInstant('2026-11-01', '01:30', 'America/New_York')).toBe('');
  expect(handoverInstant('2026-12-07', '07:00', 'invalid-zone')).toBe('');
  expect(handoverInstant('2026-02-30', '07:00', 'Asia/Kolkata')).toBe('');
});

it('keeps both handovers inside configured weekdays with exclusive closing', () => {
  const schedule = { timeZone: 'Asia/Kolkata', windows: [{ day: 'MONDAY', open: '07:00', close: '19:00' }] };
  expect(handoverHoursError(schedule, '2026-12-07', '07:00', 'pickup')).toBe('');
  expect(handoverHoursError(schedule, '2026-12-07', '19:00', 'return')).toMatch(/return/);
  expect(handoverHoursError(schedule, '2026-12-08', '07:00', 'pickup')).toMatch(/pickup/);
  expect(handoverHoursError(null, '2026-12-08', '07:00', 'pickup')).toBe('');
});


it('retains the booked offset in the owner and renter receipt', () => {
  expect(formatRecordedHandover('2026-11-01T01:30:00-04:00', 'America/New_York')).toContain('UTC-04:00');
  expect(formatRecordedHandover('2026-11-01T01:30:00-05:00', 'America/New_York')).toContain('UTC-05:00');
});
