import { test, expect } from '@playwright/test';
import { installMobileFixtures, mobileUser } from './fixtures/mobile';
import { chooseDate } from './fixtures/datePicker';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, timezoneId: 'America/Los_Angeles' });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => console.log('Date picker browser error:', error.message));
  page.on('console', message => { if (message.type() === 'error' && message.text().includes('ErrorBoundary')) console.log(message.text()); });
});

test('birthday year selection, clearing, and save survive reload without a timezone shift', async ({ page }) => {
  await installMobileFixtures(page);
  let profile = { ...mobileUser, date_of_birth: '1999-04-05' };
  await page.route('**/api/v1/users/me', route => {
    if (route.request().method() === 'PATCH') profile = { ...profile, ...route.request().postDataJSON() };
    return route.fulfill({ json: profile });
  });
  await page.goto('/profile');
  await expect(page.getByLabel('Date of Birth', { exact: true })).toContainText('Apr 5, 1999');
  await chooseDate(page, 'Date of Birth', '1988-02-29');
  await page.getByRole('button', { name: 'Save Profile Changes' }).click();
  await expect(page.getByText('Profile updated successfully.')).toBeVisible();
  expect(profile.date_of_birth).toBe('1988-02-29');
  await page.reload(); await expect(page.getByLabel('Date of Birth', { exact: true })).toContainText('Feb 29, 1988');
  await page.getByLabel('Date of Birth', { exact: true }).click();
  await page.getByRole('dialog', { name: /calendar$/ }).getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByLabel('Date of Birth', { exact: true })).toContainText('Select a date');
});

test('event dates block past days and end dates before the start', async ({ page }) => {
  await installMobileFixtures(page);
  await page.goto('/events/create');
  await chooseDate(page, 'Start Date *', '2027-01-15');
  await page.getByRole('button', { name: 'End Date (Optional)', exact: true }).click();
  const calendar = page.getByRole('dialog', { name: /calendar$/ });
  await expect(calendar.locator('[data-present] [data-date="2027-01-14"]')).toBeDisabled();
  await calendar.locator('[data-present] [data-date="2027-01-16"]').click();
  await expect(calendar).toBeHidden();
  await expect(page.getByRole('button', { name: 'End Date (Optional)', exact: true })).toContainText('Jan 16, 2027');
});

test('calendar opens above clipped forms, stays in a 320px viewport, and restores keyboard focus', async ({ page }) => {
  await installMobileFixtures(page); await page.setViewportSize({ width: 320, height: 480 });
  await page.goto('/rent/bikes/listing-one');
  const trigger = page.getByRole('button', { name: 'Start date', exact: true });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.evaluate(element => { element.closest('.app-date-field').parentElement.style.overflow = 'hidden'; });
  await trigger.click();
  const calendar = page.getByRole('dialog', { name: /calendar$/ });
  await expect(calendar).toBeInViewport();
  const box = await calendar.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(321);
  expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(481);
  await expect(calendar).toHaveJSProperty('popover', 'manual');
  expect(await calendar.evaluate(element => element.matches(':popover-open'))).toBe(true);
  const focusedDay = await calendar.locator('[data-date]:focus').getAttribute('data-date');
  await page.keyboard.press('ArrowRight');
  await expect(calendar.locator('[data-date]:focus')).toHaveCount(1);
  await expect(calendar.locator('[data-date]:focus')).not.toHaveAttribute('data-date', focusedDay);
  await page.keyboard.press('Escape'); await expect(calendar).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(calendar).toBeInViewport();
  await expect(calendar).toHaveCSS('opacity', '1');
  await page.screenshot({ path: '/tmp/ridersync-arc-date-picker-mobile.png' });
  await page.mouse.click(4, 4);
  await expect(calendar).toBeHidden();
});

test('ride date uses the same picker and retains its selected value through the route step', async ({ page }) => {
  await installMobileFixtures(page); await page.setViewportSize({ width: 320, height: 844 }); await page.goto('/rides');
  await page.getByRole('button', { name: /Plan a ride/i }).click();
  await page.getByLabel('Ride Title').fill('Arc date picker ride');
  await chooseDate(page, 'Ride Date & Time', '2027-01-15');
  await page.getByRole('button', { name: /Next: Route Details/ }).click();
  await page.getByRole('button', { name: /Back/ }).click();
  await expect(page.getByLabel('Ride Date & Time')).toContainText('Jan 15, 2027');
  expect(await page.locator('main').first().evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(321);
});

test('publishing a map-planned ride preserves the chosen local departure instant', async ({ page }) => {
  await installMobileFixtures(page); await page.setViewportSize({ width: 1280, height: 900 });
  let published;
  await page.route('**/api/v1/rides', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    published = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { ...published, id: 'ride-one', creator_id: mobileUser.id } });
  });
  await page.route('**/api/v1/geocoding/search?**', route => {
    const start = new URL(route.request().url()).searchParams.get('q').includes('Kochi');
    return route.fulfill({ json: { results: [{ name: start ? 'Kochi stop' : 'Thrissur stop', latitude: start ? 9.93 : 10.52, longitude: start ? 76.26 : 76.21 }] } });
  });
  await page.route('**/api/v1/routing/calculate-route', route => route.fulfill({ json: {
    geometry: { type: 'LineString', coordinates: [[76.26, 9.93], [76.21, 10.52]] }, distance_meters: 75000, duration_seconds: 5400, eta_formatted: '1 hrs 30 mins', instructions: [],
  } }));
  await page.goto('/rides'); await page.getByRole('button', { name: /Plan a ride/i }).click();
  await page.getByLabel('Ride Title').fill('Scheduled map ride');
  await chooseDate(page, 'Ride Date & Time', '2027-01-15');
  await page.getByRole('button', { name: /Next: Route Details/ }).click();
  await page.getByRole('button', { name: 'Open Map', exact: true }).click();
  await page.getByPlaceholder('Choose starting point...').fill('Kochi');
  await page.getByRole('button', { name: 'Kochi stop Landmark', exact: true }).click();
  await page.getByPlaceholder('Choose destination...').fill('Thrissur');
  await page.getByRole('button', { name: 'Thrissur stop Landmark', exact: true }).click();
  await page.getByRole('button', { name: 'Review Ride', exact: true }).click();
  await page.getByRole('button', { name: 'Publish Ride', exact: true }).click();
  await expect.poll(() => published?.scheduled_at).toBe('2027-01-15T16:30:00.000Z');
});
