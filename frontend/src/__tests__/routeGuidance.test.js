import { expect, it } from 'vitest';
import { routeEstimateLabel, routeProfileLabel, straightLineOnly } from '../lib/routeGuidance';

it('labels the reported upstream profile and leaves unsupported or missing evidence unknown', () => {
  expect(routeProfileLabel({ routing: { provider: 'graphhopper', effective_profile: 'car', route_kind: 'road' } })).toBe('Car-road directions · GraphHopper');
  expect(routeProfileLabel({ routing: { provider: 'osrm', requested_profile: 'cruiser', route_kind: 'road' } })).toBe('Routing profile unreported');
  expect(routeProfileLabel({})).toBe('Routing profile unreported');
});

it('never shows an ETA for a straight-line distance, even if the provider returns a time', () => {
  const route = { routing: { route_kind: 'straight_line' }, eta_formatted: '20 mins', distance_meters: 2310 };
  expect(straightLineOnly(route)).toBe(true);
  expect(routeEstimateLabel(route)).toBe('2.3 km straight-line · ETA unavailable');
});
