import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide } from './fixtures/mobile';

test('the confirmed airport label and point survive publishing and reopening a ride', async ({ page }) => {
  await installMobileFixtures(page);
  const title = 'Ride to Kochi International Airport';
  const rideId = 'airport-ride';
  const airport = { name: 'Cochin International Airport, Nedumbassery', latitude: 10.1522, longitude: 76.4019 };
  let saved = {
    revision: 4,
    draft: {
      title, privacy: 'PRIVATE', step: 2, departure_mode: 'IMMEDIATE',
      waypoints: [
        { id: 'start', name: 'Kollam, Kerala, India', latitude: 8.8932, longitude: 76.5864 },
        { id: 'finish', name: 'Vagamon Heights, Kerala, India', latitude: 9.6865, longitude: 76.906 },
      ],
    },
  };
  let published = null;
  const requests = [];
  await page.route('**/api/v1/rides/me/draft', route => {
    if (route.request().method() === 'PUT') {
      saved = { revision: saved.revision + 1, draft: route.request().postDataJSON().draft };
    }
    return route.fulfill({ json: saved });
  });
  await page.route('**/api/v1/geocoding/search?**', route => route.fulfill({
    json: { results: [{ name: 'Airport road', latitude: 10.15, longitude: 76.39 }, airport] },
  }));
  await page.route(/\/api\/v1\/rides(?:\?.*)?$/, route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON();
    requests.push(body);
    published = { ...mobileRide, ...body, id: rideId, status: 'PLANNED' };
    saved = { revision: saved.revision + 1, draft: null };
    return route.fulfill({ status: 201, json: published });
  });
  await page.route(`**/api/v1/rides/${rideId}`, route => route.fulfill({ json: published }));

  await page.goto('/rides?draft=1');
  const destination = page.getByRole('group', { name: 'Destination' });
  const query = destination.getByRole('textbox', { name: 'Destination' });
  await expect(query).toHaveValue('Vagamon Heights, Kerala, India');
  await query.fill('Kochi International Airport');
  const reviewButton = page.getByRole('button', { name: 'Next: Review Ride' });
  await reviewButton.click();
  await expect(page.getByText('Destination: enter a place and confirm its map point before reviewing.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Review your ride' })).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await destination.getByRole('button', { name: 'Find places' }).click();
  await destination.getByRole('button', { name: /Cochin International Airport, Nedumbassery/ }).click();
  await reviewButton.click();
  const review = page.getByRole('dialog', { name: 'Review your ride' });
  await expect(review).toContainText(`${airport.name} · 10.1522, 76.4019`);
  await review.getByRole('button', { name: 'Publish Ride' }).click();
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
  expect(requests).toHaveLength(1);
  const savedPoint = { location_name: airport.name, latitude: airport.latitude, longitude: airport.longitude };
  expect(requests[0].end_location_name).toBe(airport.name);
  expect(requests[0].waypoints.at(-1)).toMatchObject(savedPoint);

  await page.goto(`/rides/${rideId}`);
  await expect(page.getByRole('region', { name: 'Ride route' })).toContainText(airport.name);
  const reloaded = page.waitForResponse(response => response.url().endsWith(`/api/v1/rides/${rideId}`) && response.ok());
  await page.reload();
  const persisted = await (await reloaded).json();
  expect(persisted.waypoints.at(-1)).toMatchObject(savedPoint);
  const route = page.getByRole('region', { name: 'Ride route' });
  await expect(route).toContainText(airport.name);
  await expect(route).not.toContainText('Vagamon Heights');
});
