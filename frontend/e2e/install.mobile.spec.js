import { test, expect } from './fixtures/test';
import { mobileUser } from './fixtures/mobile';

const code = 'aB3dE7wQ';
const title = 'Sunday ride to Munnar';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ridersync_storage_consent', JSON.stringify({
      value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
    }));
  });
});

test('the public homepage offers a keyboard-accessible web route while native releases are unavailable', async ({ page }) => {
  await page.goto('/');
  const products = page.getByRole('region', { name: 'Our Products' });
  await expect(products.getByRole('heading', { name: 'RiderSync for Android' })).toBeVisible();
  await expect(products.getByRole('heading', { name: 'RiderSync for iPhone' })).toBeVisible();
  await expect(products.getByText(/Android 7\.0 or later/)).toBeVisible();
  await expect(products.getByText(/iOS 15 or later/)).toBeVisible();
  await expect(products.getByText(/unavailable for public download/i)).toHaveCount(2);
  await expect(products.getByRole('link')).toHaveCount(1);
  const web = products.getByRole('link', { name: 'Continue in browser', exact: true });
  await web.focus();
  await expect(web).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'RiderSync account' })).toBeVisible();
});

test('a new rider can reopen a friend’s link, sign in and join that exact ride', async ({ page }) => {
  const joined = [];
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const ride = { id: 'invited-ride', title, privacy: 'PRIVATE', status: 'PUBLISHED', waypoints: [] };
    let json = [];
    if (path === '/auth/login') json = { access_token: 'test-token', user: mobileUser };
    else if (path === '/users/me') json = mobileUser;
    else if (path === '/rides/code/' + code || path === '/rides/invited-ride') json = ride;
    else if (path.startsWith('/rides/join-by-code/')) {
      joined.push({ method: route.request().method(), code: path.split('/').pop() });
      json = { ride_id: ride.id, user_id: mobileUser.id, status: 'ACCEPTED' };
    }
    return route.fulfill({ json });
  });
  await page.goto('/join/' + code);
  const products = page.getByRole('region', { name: 'Our Products' });
  await expect(products.getByRole('textbox', { name: 'Ride code' })).toHaveValue(code);
  await expect(products.getByRole('button', { name: 'Copy ride code' })).toBeVisible();
  await page.reload();
  await expect(products.getByRole('textbox', { name: 'Ride code' })).toHaveValue(code);
  await products.getByRole('link', { name: 'Continue to ride in browser' }).click();
  const account = page.getByRole('dialog', { name: 'RiderSync account' });
  await account.getByPlaceholder('Enter your username or email').fill('rider@example.com');
  await account.getByPlaceholder('Enter your password').fill('FixturePassword!3');
  await account.getByRole('button', { name: 'Login to RiderSync' }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  expect(joined).toEqual([]);
  await page.getByRole('button', { name: 'Confirm & Join' }).click();
  await expect.poll(() => joined).toEqual([{ method: 'POST', code }]);
  await expect(page).toHaveURL(/\/rides\/invited-ride$/);
  expect(await page.evaluate(() => sessionStorage.getItem('pendingJoinCode'))).toBeNull();
});
