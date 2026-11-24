import { describe, expect, it } from 'vitest';
import { sharedAuthReturn } from './sharedAuthReturn';

describe('shared link sign-in destinations', () => {
  it.each([
    ['/events/club-breakfast?source=invite', 'View shared event'],
    ['/rides/Ride_A#ride-plan-updates', 'View shared ride'],
    ['/rent/bikes/bike-42?date=2026-12-03', 'View shared motorcycle listing'],
    ['/join/aB3x9', 'Open a ride invite'],
    ['/join/create', 'Open a ride invite'],
  ])('keeps the exact local path %s', (path, title) => {
    expect(sharedAuthReturn(path)).toEqual({ path, title });
  });

  it.each([
    '//external.example/events/abc', 'https://external.example/events/abc',
    '/\\external.example/events/abc', '/events/%2f%2fexternal.example', '/events/%2e%2e',
    '/events/../admin', '/events/create', '/events/x/ops', '/rent/bikes/a/edit',
    '/join/abc', '/events/a\nLocation:/admin', '/events/x?value=' + 'a'.repeat(1536),
    '/admin', null,
  ])('rejects an unsafe or unrelated return destination %s', value => {
    expect(sharedAuthReturn(value)).toBeNull();
  });
});
