import { test, expect } from './fixtures/test';

const rideId = 'live-ride-fixture';
const participants = [
  { userId: 'leader-one', fullName: 'Leader One', role: 'LEADER', status: 'ACCEPTED' },
  { userId: 'rider-two', fullName: 'Rider Two', role: 'RIDER', status: 'ACCEPTED' },
];

for (const order of [['leader-one', 'rider-two'], ['rider-two', 'leader-one']]) {
  test(`both riders see each other with a failed stream and a wrong device clock: ${order.join(' then ')}`, async ({ browser }) => {
    test.setTimeout(60000);
    const locations = new Map();
    const grants = new Map();
    const contexts = [];
    const pages = [];
    try {
      for (const [index, id] of order.entries()) {
        const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 9.93 + index * 0.01, longitude: 76.26 } });
        contexts.push(context);
        await context.addInitScript(() => localStorage.setItem('ridersync_token', 'fixture-token'));
        await context.route('https://basemaps.cartocdn.com/**', route => route.fulfill({ json: {
          version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef5f3' } }],
        } }));
        // Reproduce a viewer whose streaming connection never succeeds. Real
        // browser GPS, API polling and MapLibre markers still have to cooperate.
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
            const grant = route.request().postDataJSON().request_id;
            grants.set(id, grant);
            return route.fulfill({ json: { grant_id: grant, expires_at: new Date(Date.now() + 3600000).toISOString() } });
          }
          if (path.startsWith(sharingPath + '/')) {
            if (path.split('/').at(-1) !== grants.get(id)) return route.fulfill({ status: 403 });
            if (route.request().method() === 'DELETE') { locations.delete(id); grants.delete(id); }
            return route.fulfill({ status: 204 });
          }
          if (path.endsWith('/statuses')) return route.fulfill({ json: [] });
          if (path.endsWith('/participants')) return route.fulfill({ json: participants });
          if (path === '/api/v1/ws/clock') return route.fulfill({ json: { server_time: new Date().toISOString() } });
          if (path === `/api/v1/rides/${rideId}/locations`) {
            // A slow history database must not delay the live acknowledgement.
            await new Promise(resolve => setTimeout(resolve, 3000));
            return route.fulfill({ json: {} }).catch(() => {});
          }
          if (path === '/api/v1/ws/locations') return route.fulfill({ json: [...locations.values()] });
          if (path === '/api/v1/ws/broadcast') {
            const data = route.request().postDataJSON();
            const grant = route.request().headers()['x-ride-sharing-grant'];
            if (!grant || grant !== grants.get(id)) return route.fulfill({ status: 403 });
            const age = Date.now() - Date.parse(data.timestamp);
            if (age > 120000 || age < -5000) return route.fulfill({ status: 400, contentType: 'text/plain', body: age > 120000 ? 'stale location payload' : 'future location timestamp' });
            if (data.speed_kmh === -1) locations.delete(id);
            else locations.set(id, { ...data, user_id: id });
            return route.fulfill({ json: { status: 'broadcasted' } });
          }
          return route.fulfill({ json: {} });
        });
        const page = await context.newPage();
        if (index === 1) await page.clock.setSystemTime(Date.now() + (order[0] === 'leader-one' ? -600000 : 600000));
        pages.push(page);
        await page.goto(`/maps/${rideId}`);
        expect(locations.has(id)).toBe(false);
        await page.getByRole('button', { name: 'Share GPS with ride members' }).click();
        await page.getByRole('button', { name: 'Share for up to 1 hour' }).click();
        await expect.poll(() => locations.has(id)).toBe(true);
        await page.getByRole('button', { name: 'Live sharing details' }).click();
        await expect(page.getByText('Your location is shared with this ride', { exact: true })).toBeVisible({ timeout: 2000 });
      }
      for (const [index, page] of pages.entries()) {
        const other = order[1 - index];
        await expect(page.locator(`.gmaps-rider-wrapper[data-rider-id="${other}"]`)).toBeVisible({ timeout: 20000 });
        await expect(page.getByRole('button', { name: '1 other rider live · Show riders' })).toBeVisible();
        await expect(page.locator(`.gmaps-rider-wrapper[data-rider-id="${order[index]}"]`)).toBeVisible();
      }
      const remoteMarker = pages[0].locator(`.gmaps-rider-wrapper[data-rider-id="${order[1]}"]`);
      const oldStyle = await remoteMarker.getAttribute('style');
      await contexts[1].setGeolocation({ latitude: 9.96, longitude: 76.28 });
      await expect(remoteMarker).not.toHaveAttribute('style', oldStyle, { timeout: 20000 });
      await pages[0].getByRole('button', { name: '1 other rider live · Show riders' }).click();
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
