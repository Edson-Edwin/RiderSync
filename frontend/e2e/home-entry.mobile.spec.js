import { test, expect } from './fixtures/test';
import { mobileUser } from './fixtures/mobile';

const code = 'aB3dE7wQ';
const privateTitle = 'Sunday ride to Munnar';

test.use({ viewport: { width: 360, height: 740 }, reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ridersync_storage_consent', JSON.stringify({
    value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
  })));
});

test('a signed-out rider can start in the first viewport and approve the invite after signing in', async ({ page }) => {
  const opened = [];
  const joined = [];
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const ride = { id: 'private-ride', title: privateTitle, privacy: 'PRIVATE', status: 'PUBLISHED', waypoints: [] };
    let json = [];
    if (path === '/auth/login') json = { access_token: 'test-token', user: mobileUser };
    else if (path === '/users/me') json = mobileUser;
    else if (path === '/rides/code/' + code) {
      opened.push(code);
      json = ride;
    } else if (path === '/rides/private-ride') json = ride;
    else if (path === '/rides/join-by-code/' + code) {
      joined.push(route.request().method());
      json = { ride_id: ride.id, user_id: mobileUser.id, status: 'ACCEPTED' };
    }
    return route.fulfill({ json });
  });

  await page.goto('/');
  const form = page.getByRole('form', { name: 'Open a ride invitation' });
  const open = form.getByRole('button', { name: 'Open invite' });
  await expect(open).toBeInViewport();
  await expect(page.getByText(privateTitle)).toHaveCount(0);
  expect(opened).toEqual([]);
  await form.getByRole('textbox').fill(code);
  await open.click();

  const account = page.getByRole('dialog', { name: 'RiderSync account' });
  await expect(account).toBeVisible();
  expect(opened).toEqual([]);
  await account.getByPlaceholder('Enter your username or email').fill('rider@example.com');
  await account.getByPlaceholder('Enter your password').fill('FixturePassword!3');
  await account.getByRole('button', { name: 'Login to RiderSync' }).click();
  await expect(page.getByRole('heading', { name: privateTitle })).toBeVisible();
  expect(opened).toContain(code);
  expect(joined).toEqual([]);
  await page.getByRole('button', { name: 'Confirm & Join' }).click();
  await expect.poll(() => joined).toEqual(['POST']);
});

for (const [label, pathname, heading] of [
  ['Plan a ride', '/rides?draft=1', 'Create Group Ride'],
  ['Host an event', '/events/create', 'Create New Event'],
  ['List a rental bike', '/rental-owner/bikes/new', 'Add Motorcycle to Rental Fleet'],
]) {
  test(label + ' opens the corresponding form after sign-in', async ({ page }) => {
    await page.route('**/api/v1/**', route => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
      let json = [];
      if (path === '/auth/login') json = { access_token: 'test-token', user: mobileUser };
      else if (path === '/users/me') json = mobileUser;
      else if (path === '/rides/me/draft') json = { revision: 0, draft: null };
      else if (path === '/rent/owner/status') json = { isOwner: true };
      return route.fulfill({ json });
    });
    await page.goto('/');
    await page.getByRole('navigation', { name: 'Start with RiderSync' }).getByRole('link', { name: label }).click();
    await expect(page).toHaveURL(url => url.pathname + url.search === pathname);
    const account = page.getByRole('dialog', { name: 'RiderSync account' });
    await expect(account).toBeVisible();
    await account.getByPlaceholder('Enter your username or email').fill('rider@example.com');
    await account.getByPlaceholder('Enter your password').fill('FixturePassword!3');
    await account.getByRole('button', { name: 'Login to RiderSync' }).click();
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(page).toHaveURL(url => url.pathname + url.search === pathname);
  });
}
