import { installMobileFixtures, mobileRide, mobileUser } from './mobile';

export const participants = [
  { user_id: mobileUser.id, full_name: mobileUser.full_name, status: 'ACCEPTED' },
  { user_id: 'friend', full_name: 'Anita Rider', status: 'ACCEPTED' },
];
export const ride = { ...mobileRide, privacy: 'PRIVATE', join_code: 'RIDE123', vehicle_profile: 'motorcycle', participants,
  waypoints: [{ id: 'finish', sequence_order: 2, location_name: 'Munnar', latitude: 10.08, longitude: 77.06 },
    { id: 'start', sequence_order: 0, location_name: 'Kochi', latitude: 9.93, longitude: 76.26 },
    { id: 'stop', sequence_order: 1, location_name: 'Meeting cafe', latitude: 10.0, longitude: 76.8 }] };
export const sheetFor = page => page.getByRole('dialog', { name: ride.title, exact: true });
export async function setup(page) {
  await installMobileFixtures(page);
  await page.route('**/ws/tracking?**', route => route.fulfill({ contentType: 'text/event-stream', body: ': connected\n\n' }));
  await page.route('**/api/v1/rides/ride-one/member-view', route => route.fulfill({ status: 404, json: {} }));
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: ride }));
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: participants }));
}
