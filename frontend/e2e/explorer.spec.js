import { test, expect } from './fixtures/test';

const user = { id: 'mock-user-123', email: 'test@example.com', fullName: 'Test Rider', role: 'USER' };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ridersync_token', 'mock-valid-token'));
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ json: path === '/api/v1/users/me' ? user : path === '/api/v1/rent/owner/status' ? {} : [] });
  });
  // Exercise the real WebGL map with a deterministic style, without a tile provider dependency.
  await page.route('https://basemaps.cartocdn.com/**', route => route.fulfill({ json: {
    version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef5f3' } }],
  } }));
  await page.route('**/api/v1/geocoding/search**', route => {
    const start = new URL(route.request().url()).searchParams.get('q')?.includes('Kochi');
    return route.fulfill({ json: { results: [{ name: start ? 'Kochi fixture' : 'Thrissur fixture', latitude: start ? 9.93 : 10.52, longitude: start ? 76.26 : 76.21 }] } });
  });
});

async function selectStops(page) {
  await page.goto('/maps');
  await expect(page.getByText('Route Planner', { exact: true })).toBeVisible();
  await expect(page.locator('.maplibregl-canvas')).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Fuel|Mechanic|Food & Cafe|Clinic|ATM|Stay)$/ })).toHaveCount(0);
  await page.getByPlaceholder('Choose starting point...').fill('Kochi');
  await page.getByText('Kochi fixture', { exact: true }).click();
  await page.getByPlaceholder('Choose destination...').fill('Thrissur');
  await page.getByText('Thrissur fixture', { exact: true }).click();
}

test('calculates a road route from searched stops', async ({ page }) => {
  const mapErrors = [];
  page.on('pageerror', error => mapErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && /worker failed/i.test(message.text())) mapErrors.push(message.text()); });
  let requestBody;
  await page.route('**/api/v1/routing/calculate-route', route => {
    requestBody = route.request().postDataJSON();
    return route.fulfill({ json: { geometry: { type: 'LineString', coordinates: [[76.26, 9.93], [76.25, 10.2], [76.21, 10.52]] },
      distance_meters: 75000, duration_seconds: 5400, eta_formatted: '1 hrs 30 mins', instructions: [{ text: 'Head north' }] } });
  });
  await selectStops(page);
  await expect(page.getByText('75.0 km · Estimated time 1 hrs 30 mins', { exact: true })).toBeVisible();
  expect(requestBody.waypoints).toEqual([{ latitude: 9.93, longitude: 76.26 }, { latitude: 10.52, longitude: 76.21 }]);
  await expect(page.getByRole('button', { name: /start ride navigation/i })).toBeEnabled();
  expect(mapErrors).toEqual([]);
});

test('shows routing failure without inventing a route', async ({ page }) => {
  await page.route('**/api/v1/routing/calculate-route', route => route.fulfill({ status: 503, json: { message: 'Map provider is unavailable' } }));
  await selectStops(page);
  await expect(page.getByRole('alert')).toContainText('Map provider is unavailable');
  await expect(page.getByRole('button', { name: /start ride navigation/i })).toBeDisabled();
});

test('a provider limit is explained and recalculation recovers when the provider is available', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/v1/routing/calculate-route', route => {
    if (++requests === 1) return route.fulfill({ status: 503, json: { message: "The map provider's request limit has been reached. Please retry later." } });
    return route.fulfill({ json: { geometry: { type: 'LineString', coordinates: [[76.26, 9.93], [76.25, 10.2], [76.21, 10.52]] },
      distance_meters: 75000, duration_seconds: 5400, eta_formatted: '1 hrs 30 mins', instructions: [{ text: 'Head north' }] } });
  });
  await selectStops(page);
  await expect(page.getByRole('alert')).toContainText('request limit');
  await expect(page.getByRole('button', { name: /start ride navigation/i })).toBeDisabled();
  await page.getByRole('button', { name: 'Recalculate Route', exact: true }).click();
  await expect(page.getByText('75.0 km · Estimated time 1 hrs 30 mins', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /start ride navigation/i })).toBeEnabled();
  expect(requests).toBe(2);
});

test('public home renders while the saved session is still being checked', async ({ page }) => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/api/v1/users/me', async route => {
    await pending;
    await route.fulfill({ json: user });
  });
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('Checking your session…', { exact: true })).toHaveCount(0);
  } finally { release(); }
});
