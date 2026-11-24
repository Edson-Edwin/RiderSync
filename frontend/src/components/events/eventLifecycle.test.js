import { describe, expect, it } from 'vitest';
import { eventLifecycle, eventRegistrationHistory } from './eventLifecycle';

const start = '2030-04-09T06:30:00+05:30';
const end = '2030-04-09T02:00:00Z';
const startMs = Date.parse(start);
const endMs = Date.parse(end);
const event = { status: 'PUBLISHED', start_at: start, end_at: end };

describe('event lifecycle', () => {
  it('closes at the start and distinguishes the actual end regardless of stored published status', () => {
    expect(eventLifecycle(event, startMs - 1)).toEqual({ state: 'upcoming', nextBoundaryAt: startMs });
    expect(eventLifecycle(event, startMs)).toEqual({ state: 'started', nextBoundaryAt: endMs });
    expect(eventLifecycle(event, endMs - 1)).toEqual({ state: 'started', nextBoundaryAt: endMs });
    expect(eventLifecycle(event, endMs)).toEqual({ state: 'ended', nextBoundaryAt: null });
  });

  it('respects explicit status before using the clock', () => {
    expect(eventLifecycle({ ...event, status: 'CANCELLED' }, endMs)).toEqual({ state: 'cancelled', nextBoundaryAt: null });
    expect(eventLifecycle({ ...event, status: 'COMPLETED' }, startMs - 1)).toEqual({ state: 'ended', nextBoundaryAt: null });
    expect(eventLifecycle({ ...event, status: 'ONGOING' }, startMs - 1)).toEqual({ state: 'started', nextBoundaryAt: endMs });
    expect(eventLifecycle({ ...event, status: 'DRAFT' }, startMs - 1)).toEqual({ state: 'unavailable', nextBoundaryAt: null });
  });

  it('uses legacy date aliases while honoring an explicitly absent end and ignoring a reversed end', () => {
    const legacy = { status: 'PUBLISHED', start_date: start, end_date: end };
    expect(eventLifecycle(legacy, endMs).state).toBe('ended');
    expect(eventLifecycle({ ...legacy, end_at: null }, endMs)).toEqual({ state: 'started', nextBoundaryAt: null });
    expect(eventLifecycle({ ...event, end_at: '2029-01-01T00:00:00Z' }, endMs)).toEqual({ state: 'started', nextBoundaryAt: null });
  });

  it('treats invalid and zone-relative schedules as unavailable', () => {
    for (const value of ['2030-04-09', '2030-04-09T06:30:00', '2030-02-30T06:30:00Z', '2030-04-09T24:00:00Z', 'unknown']) {
      expect(eventLifecycle({ ...event, start_at: value, end_at: null }, startMs - 1)).toEqual({ state: 'unavailable', nextBoundaryAt: null });
    }
  });

  it('rounds a fractional boundary up to the next clock tick and preserves a distant deadline', () => {
    expect(eventLifecycle({ ...event, start_at: '2030-04-09T06:30:00.000123+05:30' }, startMs)).toEqual({ state: 'upcoming', nextBoundaryAt: startMs + 1 });
    expect(eventLifecycle(event, Date.parse('2028-01-01T00:00:00Z'))).toEqual({ state: 'upcoming', nextBoundaryAt: startMs });
  });

  it('keeps a historical registration distinct from a valid admission', () => {
    expect(eventRegistrationHistory('GOING')).toBe('You previously had a confirmed place.');
    expect(eventRegistrationHistory('WAITLISTED')).toBe('You were on the waitlist for this event.');
    expect(eventRegistrationHistory('CANCELLED')).toBe('Your registration was cancelled.');
    expect(eventRegistrationHistory('REJECTED')).toBe('The organizer declined your waitlist request.');
    expect(eventRegistrationHistory(undefined)).toBeNull();
  });
});
