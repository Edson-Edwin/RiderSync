import { test, expect } from './fixtures/test';
import { installBuiltAssets } from './fixtures/assets';
import { installMockGps } from './fixtures/gps';

const rideId = 'live-ride-fixture';
const participants = [
  { userId: 'leader-one', fullName: 'Leader One', role: 'LEADER', status: 'ACCEPTED' },
  { userId: 'rider-two', fullName: 'Rider Two', role: 'RIDER', status: 'ACCEPTED' },
  { userId: 'invited-three', fullName: 'Invited Three', role: 'RIDER', status: 'INVITED' },
];

function distanceFromMapCenter(marker) {
  return marker.evaluate(element => {
    const point = element.getBoundingClientRect();
    const canvas = element.closest('.maplibregl-map').querySelector('canvas').getBoundingClientRect();
    return Math.hypot(point.x + point.width / 2 - canvas.x - canvas.width / 2,
      point.y + point.height / 2 - canvas.y - canvas.height / 2);
  });
}

for (const order of [['leader-one', 'rider-two'], ['rider-two', 'leader-one']]) {
  test(`both riders see each other with a failed stream and a wrong device clock: ${order.join(' then ')}`, async ({ browser }) => {
    test.setTimeout(60000);
    const locations = new Map();
    const grants = new Map();
    const locationWrites = new Set();
    const rejectedBroadcasts = new Map();
    const contexts = [];
    const pages = [];
    try {
      for (const [index, id] of order.entries()) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
        contexts.push(context);
        await installMockGps(context, { latitude: 9.93 + index * 0.01, longitude: 76.26 });
        await context.addInitScript(() => {
          localStorage.setItem('ridersync_token', 'fixture-token');
          localStorage.setItem('ridersync_storage_consent', JSON.stringify({
            value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
          }));
        });
        await context.route('https://basemaps.cartocdn.com/**', route => route.fulfill({ json: {
          version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef5f3' } }],
        } }));
        // Exercise the app's GPS callbacks and polling with a deterministic device fix
        // and no server-sent events. The map and consent UI run unmodified.
        await context.route('**/ws/tracking?**', route => route.abort());
        await context.route('**/api/v1/**', async route => {
          const path = new URL(route.request().url()).pathname;
          if (path === '/api/v1/users/me') return route.fulfill({ json: { id, fullName: participants.find(p => p.userId === id).fullName, role: 'USER', email: `${id}@example.com` } });
          if (path === `/api/v1/rides/${rideId}`) return route.fulfill({ json: { id: rideId, status: 'ACTIVE', participants,
            waypoints: [{ latitude: 9.93, longitude: 76.26, locationName: 'Start' }, { latitude: 10.0, longitude: 76.3, locationName: 'Finish' }],
            route_geometry: { type: 'LineString', coordinates: [[76.26, 9.93], [76.3, 10.0]] },
          } });
          const sharingPath = `/api/v1/rides/${rideId}/group-sharing`;
          if (path === sharingPath) {
            const grant = { id: route.request().postDataJSON().request_id, expiresAt: Date.now() + 3600000 };
            grants.set(id, grant);
            return route.fulfill({ json: { grant_id: grant.id, expires_at: new Date(grant.expiresAt).toISOString() } });
          }
          if (path.startsWith(sharingPath + '/')) {
            if (path.split('/').at(-1) !== grants.get(id)?.id) return route.fulfill({ status: 403 });
            if (route.request().method() === 'DELETE') { locations.delete(id); grants.delete(id); }
            return route.fulfill({ status: 204 });
          }
          if (path.endsWith('/statuses')) return route.fulfill({ json: [] });
          if (path.endsWith('/participants')) return route.fulfill({ json: participants });
          if (path === '/api/v1/ws/clock') return route.fulfill({ json: { server_time: new Date().toISOString() } });
          if (path === `/api/v1/rides/${rideId}/locations`) {
            if (route.request().method() === 'POST') locationWrites.add(id);
            // A slow history database must not delay the live acknowledgement.
            await new Promise(resolve => setTimeout(resolve, 3000));
            return route.fulfill({ json: {} }).catch(() => {});
          }
          if (path === '/api/v1/ws/locations') {
            const now = Date.now();
            return route.fulfill({ json: [...locations].flatMap(([rider, location]) => {
              const grant = grants.get(rider);
              if (!grant || grant.expiresAt <= now) return [];
              return [{ ...location, age_seconds: Math.max(0, (now - Date.parse(location.timestamp)) / 1000),
                sharing_remaining_seconds: (grant.expiresAt - now) / 1000 }];
            }) });
          }
          if (path === '/api/v1/ws/broadcast') {
            locationWrites.add(id);
            const data = route.request().postDataJSON();
            const grant = route.request().headers()['x-ride-sharing-grant'];
            if (!grant || grant !== grants.get(id)?.id) {
              rejectedBroadcasts.set(id, 'missing or mismatched grant');
              return route.fulfill({ status: 403 });
            }
            const age = Date.now() - Date.parse(data.timestamp);
            if (!Number.isFinite(age) || age > 120000 || age < -5000) {
              rejectedBroadcasts.set(id, 'invalid or uncorrected GPS timestamp');
              return route.fulfill({ status: 400, json: { message: rejectedBroadcasts.get(id) } });
            }
            if (data.speed_kmh === -1) locations.delete(id);
            else locations.set(id, { ...data, user_id: id });
            return route.fulfill({ json: { status: 'broadcasted' } });
          }
          return route.fulfill({ json: {} });
        });
        const page = await context.newPage();
        await installBuiltAssets(page);
        if (index === 1) await page.clock.setSystemTime(Date.now() + (order[0] === 'leader-one' ? -600000 : 600000));
        pages.push(page);
        await page.goto(`/maps/${rideId}`);
        await page.getByRole('button', { name: 'Share GPS with ride members' }).click();
        const confirm = page.getByRole('button', { name: 'Share for up to 1 hour' });
        await expect(confirm).toBeVisible();
        expect(locationWrites.has(id)).toBe(false);
        expect(grants.has(id)).toBe(false);
        await confirm.click();
        await expect.poll(() => grants.has(id), { message: `${id} obtained a sharing grant` }).toBe(true);
        await expect.poll(() => locations.has(id) ? 'accepted' : rejectedBroadcasts.get(id) ?? 'no broadcast received',
          { message: `${id} published an authorized fresh fix` }).toBe('accepted');
        await page.getByRole('button', { name: 'Live sharing details' }).click();
        await expect(page.getByText('Your location is shared with this ride', { exact: true })).toBeVisible({ timeout: 2000 });
      }
      for (const [index, page] of pages.entries()) {
        const other = order[1 - index];
        await expect(page.locator(`.gmaps-rider-wrapper[data-rider-id="${other}"]`)).toBeVisible({ timeout: 20000 });
        await expect(page.getByRole('button', { name: '1 other rider live · Show riders' })).toBeVisible();
        await expect(page.locator(`.gmaps-rider-wrapper[data-rider-id="${order[index]}"]`)).toBeVisible();
      }
      const viewer = pages[0];
      const remoteMarker = viewer.locator(`.gmaps-rider-wrapper[data-rider-id="${order[1]}"]`);
      const oldStyle = await remoteMarker.getAttribute('style');
      await pages[1].evaluate(point => window.setTestGpsPosition(point), { latitude: 9.96, longitude: 76.28 });
      await expect.poll(() => locations.get(order[1])?.latitude).toBe(9.96);
      await expect(remoteMarker).not.toHaveAttribute('style', oldStyle, { timeout: 20000 });
      await test.step('follow a confirmed rider’s fresh position and stop following', async () => {
        const name = participants.find(person => person.userId === order[1]).fullName;
        const picker = viewer.getByRole('combobox', { name: 'Follow rider' });
        await expect(picker.locator('option')).toHaveText(['Choose a confirmed rider', name]);
        await picker.selectOption(order[1]);
        await expect(viewer.getByText(`Following ${name}.`, { exact: true })).toBeVisible();
        // The mobile camera leaves space for the map controls, so a followed
        // marker can be slightly off the unpadded canvas center.
        await expect.poll(() => distanceFromMapCenter(remoteMarker)).toBeLessThan(50);
        const followedDistance = await distanceFromMapCenter(remoteMarker);

        await viewer.getByRole('button', { name: 'Stop following' }).click();
        await expect(picker).toHaveValue('');
        await expect(viewer.getByText(`Following ${name}.`, { exact: true })).toHaveCount(0);
        await pages[1].evaluate(point => window.setTestGpsPosition(point), { latitude: 9.99, longitude: 76.31 });
        await expect.poll(() => locations.get(order[1])?.latitude).toBe(9.99);
        await expect.poll(() => distanceFromMapCenter(remoteMarker), { timeout: 20000 })
          .toBeGreaterThan(followedDistance + 15);
      });
      await viewer.getByRole('button', { name: '1 other rider live · Show riders' }).click();
      if (order[0] === 'leader-one') await pages[0].screenshot({ path: '/tmp/ridersync-two-riders-fixed.png' });
      await pages[1].getByRole('button', { name: 'Stop GPS', exact: true }).click();
      await expect(pages[1].getByText('Ride-group sharing is off', { exact: true })).toBeVisible();
      await expect(remoteMarker).toHaveCount(0, { timeout: 20000 });
      await expect(pages[0].getByText('No other live riders yet', { exact: true })).toBeVisible();
    } finally {
      await Promise.all(pages.map(page => page.unrouteAll({ behavior: 'ignoreErrors' })));
      await Promise.all(contexts.map(context => context.close()));
    }
  });
}
