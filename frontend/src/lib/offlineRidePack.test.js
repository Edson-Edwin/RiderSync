import { describe, expect, it } from 'vitest';
import { offlineItinerary, offlinePackFile, packContacts, packDigest } from './offlineRidePack';

const ride = { id: 'ride', title: 'Weekend & hill trip', join_code: 'secret-code', participants: [{ phone: 'unselected' }],
  waypoints: [{ sequence_order: 1, location_name: 'Rest <near river>', latitude: 0, longitude: -179, stop_plan: { kind: 'REST', dwell_minutes: 10 } },
    { sequence_order: 0, location_name: 'Start', latitude: 0, longitude: 179 }],
  briefing: { required_gear: 'Helmet & water' }, geometry: { source: 'third-party-tile' }, live_locations: ['live rider'] };
describe('offline ride pack', () => {
  it('writes only itinerary data and explicitly selected contacts into a self-contained document', async () => {
    const plan = offlineItinerary(ride);
    const contacts = packContacts([{ id: 7, name: 'Friend', phone_number: '+91 98765 43211', other: 'private address' }]);
    const hash = await packDigest(plan, contacts);
    const file = offlinePackFile(plan, contacts, hash, '2026-09-01T09:00:00Z');
    const html = await file.text();
    expect(html).toContain('Rest &lt;near river&gt;');
    expect(html).toContain('Helmet &amp; water');
    expect(html).toContain('Rest · 10 min');
    expect(html).toContain('tel:+919876543211');
    expect(html).toContain('Street maps, turn guidance and rider positions are unavailable offline');
    expect(html).toContain(hash.slice(0, 12));
    expect(html).not.toMatch(/<script|<img|<iframe|secret-code|private address|third-party-tile|unselected|live rider/);
    expect(plan.stops.map(s => s.lng)).toEqual([179, -179]);
    expect(file.size).toBe(new TextEncoder().encode(html).length);
  });
  it('changes version for movement, briefing or selected contacts, excluding unrelated roster and tracking changes', async () => {
    const hash = r => packDigest(offlineItinerary(r), []);
    const saved = await hash(ride);
    expect(await hash({ ...ride, participants: [], live_locations: ['new'] })).toBe(saved);
    expect(await hash({ ...ride, briefing: { required_gear: 'Raincoat' } })).not.toBe(saved);
    expect(await hash({ ...ride, waypoints: ride.waypoints.map(s => ({ ...s, latitude: 3 })) })).not.toBe(saved);
    expect(await packDigest(offlineItinerary(ride), [{ id: '7', name: 'Friend', phone: '+919876543211' }])).not.toBe(saved);
  });
  it.each([null, '', Infinity, 91])('blocks incomplete or invalid waypoint latitude %s', latitude => {
    expect(() => offlineItinerary({ ...ride, waypoints: [ride.waypoints[0], { ...ride.waypoints[1], latitude }] })).toThrow(/coordinates/);
  });
});
