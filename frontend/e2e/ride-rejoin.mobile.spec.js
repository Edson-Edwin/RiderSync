import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

test('a separated rider accepts a fixed stop, then reviews a replacement after reconnecting', async ({ page, browser, baseURL }) => {
  test.setTimeout(65000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, geolocation: { latitude: 9.9, longitude: 76.2, accuracy: 10 }, permissions: ['geolocation'] });
  const friend = await context.newPage();
  const ride = { ...mobileRide, vehicle_profile: 'car', status: 'ACTIVE', privacy: 'PRIVATE' };
  const candidates = [{ id: 'fuel', name: 'Fuel stop', latitude: 9.97, longitude: 76.31 }, { id: 'cafe', name: 'Station cafe', latitude: 10.03, longitude: 76.42 }];
  let plan, revision = 0;
  const writes = [], routes = [];
  async function install(tab, organizer) {
    const viewer = organizer ? mobileUser : { ...mobileUser, id: 'friend', full_name: 'Kiran' };
    await installMobileFixtures(tab);
    await tab.routeWebSocket('**/ws/tracking?**', () => {});
    await tab.route('**/api/v1/users/me', r => r.fulfill({ json: viewer }));
    await tab.route('**/api/v1/rides/ride-one', r => r.fulfill({ json: ride }));
    await tab.route('**/api/v1/rides/ride-one/participants', r => r.fulfill({ json: [
      { user_id: mobileUser.id, full_name: mobileUser.full_name, status: 'ACCEPTED' }, { user_id: 'friend', full_name: 'Kiran', status: 'ACCEPTED' },
    ] }));
    await tab.route('**/api/v1/rides/ride-one/leadership', r => r.fulfill({ json: { owner_id: mobileUser.id, revision: 0, offers: [], history: [] } }));
    const current = () => ({ ride_status: 'ACTIVE', can_manage: organizer, revision, candidates, plans: plan ? [plan] : [] });
    await tab.route('**/api/v1/rides/ride-one/rejoin', r => r.fulfill({ json: current() }));
    await tab.route('**/api/v1/rides/ride-one/rejoin/actions', r => {
      const data = r.request().postDataJSON();
      expect(data.revision).toBe(revision);
      revision++;
      writes.push({ user: viewer.id, ...data });
      const point = candidates.find(candidate => candidate.id === data.waypoint_id);
      plan = { ...plan, id: 'plan', user_id: 'friend', revision, status: { REQUEST: 'REQUESTED', PROPOSE: 'PROPOSED', ACCEPT: 'ACCEPTED', DECLINE: 'DECLINED' }[data.action],
        updated_at: new Date().toISOString(), ...(point && { waypoint_id: point.id, stop_name: point.name, latitude: point.latitude, longitude: point.longitude }) };
      return r.fulfill({ json: current() });
    });
    await tab.route('**/api/v1/routing/calculate-route', r => {
      routes.push(r.request().postDataJSON());
      return r.fulfill({ json: { distance_meters: 1200, duration_seconds: 240, geometry: { coordinates: [[76.2,9.9],[76.31,9.97]] } } });
    });
    await tab.goto(new URL('/rides/ride-one', baseURL).href);
    await tab.getByRole('button', { name: 'Expand sheet' }).click();
    return tab.getByRole('region', { name: 'Rejoin the group' });
  }
  const decide = async (tab, panel, trigger, confirmLabel, stop) => {
    await panel.getByRole('button', { name: trigger, exact: true }).click({ timeout: 12000 });
    const dialog = tab.getByRole('dialog', { name: confirmLabel, exact: true });
    if (stop) await dialog.getByLabel('Itinerary stop').selectOption(stop);
    await dialog.getByRole('button', { name: confirmLabel, exact: true }).click();
    await expect(dialog).toBeHidden();
  };
  try {
    const leader = await install(page, true), rider = await install(friend, false);
    await decide(friend, rider, 'Request a regroup stop', 'Request a regroup stop');
    await decide(page, leader, 'Propose regroup point', 'Propose regroup point', 'fuel');
    await expect(rider.getByText('Fuel stop', { exact: true })).toBeVisible({ timeout: 12000 });
    await expect(rider.getByRole('button', { name: /Open directions/ })).toHaveCount(0);
    await decide(friend, rider, 'Accept this stop', 'Accept this stop');
    // Deliver a fresh recorded GPS sample when the rider explicitly asks for one. Both sessions can already have a group tracking watch.
    await friend.evaluate(() => {
      Object.defineProperty(navigator.geolocation, 'getCurrentPosition', { configurable: true, value: success => success({
        timestamp: Date.now(), coords: { latitude: 9.9, longitude: 76.2, accuracy: 10 },
      }) });
    });
    await rider.getByRole('button', { name: 'Estimate from my location' }).click();
    await expect(rider.getByText(/about 4 min/)).toBeVisible();
    expect(routes).toEqual([{ vehicle_profile: 'car', waypoints: [{ latitude: 9.9, longitude: 76.2 }, { latitude: 9.97, longitude: 76.31 }] }]);
    await expect(rider.getByText(/GPS accuracy about 10 m/)).toBeVisible();
    await context.setOffline(true);
    await expect(rider.getByText(/Offline. The meeting point may have changed/)).toBeVisible();
    await expect(rider.getByRole('button', { name: /Open directions/ })).toHaveCount(0);
    await expect(leader.getByText('Stop agreed')).toBeVisible({ timeout: 12000 });
    await decide(page, leader, 'Change regroup point', 'Propose regroup point', 'cafe');
    await context.setOffline(false);
    await expect(rider.getByText('Station cafe', { exact: true })).toBeVisible({ timeout: 12000 });
    await expect(rider.getByText('Fuel stop', { exact: true })).toHaveCount(0);
    await expect(rider.getByText(/about 4 min/)).toHaveCount(0);
    await expect(rider.getByRole('button', { name: /Open directions/ })).toHaveCount(0);
    expect(writes.filter(write => write.action === 'ACCEPT')).toHaveLength(1);
    await decide(friend, rider, 'Decline this stop', 'Decline this stop');
    await expect(leader.getByText('Declined', { exact: true })).toBeVisible({ timeout: 12000 });
  } finally { await context.close(); }
});
