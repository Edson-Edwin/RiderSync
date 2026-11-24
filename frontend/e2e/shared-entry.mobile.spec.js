import { test, expect } from './fixtures/test';
import { mobileEvent, mobileListing, mobileRide, mobileUser } from './fixtures/mobile';

const eventId = '969f3444-38a9-4318-a9d9-1a423b8ed196';
const rideId = '2cad92cb-8217-4973-aa80-d25acae0b571';
const rentalId = '05429b3d-82c5-4ada-b386-1d003711fd50';
const privateId = '0297b390-72be-4040-bf0f-dc00a8dbbe06';
const removedId = '7640a8f1-791d-4fed-97d8-df6289a6faca';
const code = 'aB3dE7wQ';
const eventPath = '/events/' + eventId;
const eventTitle = 'Shared public breakfast meetup';
const rideTitle = 'Shared weekend route';
const rentalTitle = 'Shared motorcycle listing';
const signedIn = { access_token: 'fresh-link-token', user: mobileUser };
const invalidTarget = 'https://outside-ridersync.test/steal';

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

async function install(page, { expired = false } = {}) {
  await page.addInitScript(values => {
    localStorage.setItem('ridersync_storage_consent', JSON.stringify({
      value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
    }));
    if (values.expired && !sessionStorage.getItem('initial-test-session')) {
      sessionStorage.setItem('initial-test-session', 'set');
      localStorage.setItem('ridersync_token', 'expired-link-token');
      localStorage.setItem('ridersync_refresh_token', 'expired-refresh-token');
    }
  }, { expired });

  const requests = { writes: [], details: [], refreshes: 0, external: [] };
  let joinedEvent = false;
  await page.route(invalidTarget + '**', route => {
    requests.external.push(route.request().url());
    return route.abort();
  });
  await page.route('**/api/v1/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    const authorization = request.headers().authorization;
    if (path === '/auth/login' || path === '/auth/verify-otp') return route.fulfill({ json: signedIn });
    if (path === '/auth/register') return route.fulfill({ json: { message: 'OTP queued' } });
    if (path === '/auth/refresh') {
      requests.refreshes++;
      return route.fulfill({ status: 401, json: { message: 'Session expired' } });
    }
    if (path === '/users/me') {
      if (request.method() === 'PATCH') requests.writes.push({ path, authorization });
      return route.fulfill({ json: mobileUser });
    }
    if (path === '/events/' + privateId || path === '/events/' + removedId) {
      return route.fulfill({ status: 404, json: { message: 'Private fixture venue must never appear' } });
    }
    if (path === eventPath + '/rsvp') {
      requests.writes.push({ path, authorization });
      if (!authorization || authorization === 'Bearer expired-link-token') return route.fulfill({
        status: 401, json: { message: 'Session expired' },
      });
      joinedEvent = true;
      return route.fulfill({ json: { status: 'GOING' } });
    }
    if (path === eventPath) {
      requests.details.push({ path, authorization });
      return route.fulfill({ json: {
        ...mobileEvent, id: eventId, title: eventTitle, visibility: 'PUBLIC', start_at: '2099-01-15T09:00:00Z',
        location: { latitude: 9.93, longitude: 76.26, location_name: 'Public cafe' },
        capacity: 5, attendee_count: joinedEvent ? 2 : 1, registration_open: true, waitlist_available: true,
        is_joined: Boolean(authorization && joinedEvent), rsvp_status: authorization && joinedEvent ? 'GOING' : '',
      } });
    }

    const ride = { ...mobileRide, id: rideId, title: rideTitle, creator_id: 'ride-host', privacy: 'PUBLIC', status: 'PUBLISHED' };
    if (path === '/rides/' + rideId || path === '/rides/code/' + code || path === '/rent/bikes/' + rentalId) {
      requests.details.push({ path, authorization });
      if (!authorization) return route.fulfill({ status: 401, json: { message: 'Sign in to continue' } });
      return route.fulfill({ json: path.startsWith('/rent') ? {
        ...mobileListing, id: rentalId, bikeTitle: rentalTitle, currency: 'INR',
      } : ride });
    }
    if (path === '/rides/join-by-code/' + code) {
      requests.writes.push({ path, authorization });
      return route.fulfill({ json: { ride_id: rideId, user_id: mobileUser.id, status: 'ACCEPTED' } });
    }
    if (request.method() !== 'GET' && /\/rides\/|\/rent\/bookings/.test(path)) requests.writes.push({ path, authorization });
    return route.fulfill({ json: [] });
  });
  return requests;
}

async function login(page) {
  const dialog = page.getByRole('dialog', { name: 'RiderSync account' });
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder('Enter your username or email').fill('rider@example.com');
  await dialog.getByPlaceholder('Enter your password').fill('FixturePassword!3');
  await dialog.getByRole('button', { name: 'Login to RiderSync' }).click();
  await expect(dialog).toBeHidden();
}

test('an anonymous visitor previews a shared event and chooses RSVP again after login', async ({ page }) => {
  const requests = await install(page);
  await page.goto(eventPath + '?returnTo=' + encodeURIComponent(invalidTarget));
  await expect(page.getByRole('heading', { name: eventTitle, exact: true })).toBeVisible();
  expect(requests.details).toContainEqual({ path: eventPath, authorization: undefined });
  expect(requests.writes).toEqual([]);
  await page.getByRole('button', { name: 'Sign in to join', exact: true }).click();
  await login(page);
  await expect(page).toHaveURL(url => url.pathname === eventPath && url.origin !== new URL(invalidTarget).origin);
  await expect(page.getByRole('button', { name: 'Join Event (Free)', exact: true })).toBeEnabled();
  expect(requests.external).toEqual([]);
  expect(requests.writes).toEqual([]);
  await page.getByRole('button', { name: 'Join Event (Free)', exact: true }).click();
  await expect(page.getByText('Your place is confirmed.')).toBeVisible();
  expect(requests.writes).toEqual([{ path: eventPath + '/rsvp', authorization: 'Bearer fresh-link-token' }]);
});

test('registration returns to the exact shared event without private profile or automatic RSVP writes', async ({ page }) => {
  const requests = await install(page);
  await page.goto(eventPath + '?returnTo=' + encodeURIComponent(invalidTarget));
  await page.getByRole('button', { name: 'Sign in to join', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'RiderSync account' });
  await dialog.getByText('Register Now', { exact: true }).click();
  await dialog.getByPlaceholder('Enter your full name').fill('New Rider');
  await dialog.getByPlaceholder('Enter your email address').fill('new-rider@example.com');
  await dialog.getByLabel('Password', { exact: true }).fill('FixturePassword!3');
  await dialog.getByRole('button', { name: 'Create Rider Account' }).click();
  await dialog.getByPlaceholder('------').fill('123456');
  await dialog.getByRole('button', { name: 'Verify OTP' }).click();
  await expect(page).toHaveURL(/\/setup-profile$/);
  await page.getByRole('button', { name: 'Continue to shared link' }).click();
  await expect(page).toHaveURL(url => url.pathname === eventPath);
  await expect(page.getByRole('button', { name: 'Join Event (Free)', exact: true })).toBeEnabled();
  expect(requests.external).toEqual([]);
  expect(requests.writes).toEqual([]);
});

test('an expired session at a shared event goes back to the event without replaying RSVP', async ({ page }) => {
  const requests = await install(page, { expired: true });
  await page.goto(eventPath);
  await page.getByRole('button', { name: 'Join Event (Free)', exact: true }).click();
  await expect.poll(() => requests.refreshes).toBe(1);
  await expect(page).toHaveURL(url => url.pathname === eventPath);
  const dialog = page.getByRole('dialog', { name: 'RiderSync account' });
  const signIn = page.getByRole('button', { name: 'Sign in to join', exact: true });
  await expect.poll(async () => await dialog.isVisible() || await signIn.isVisible()).toBe(true);
  if (!(await dialog.isVisible())) await signIn.click();
  await login(page);
  await expect(page.getByRole('button', { name: 'Join Event (Free)', exact: true })).toBeEnabled();
  await expect(page).toHaveURL(url => url.pathname === eventPath);
  expect(requests.writes).toEqual([{ path: eventPath + '/rsvp', authorization: 'Bearer expired-link-token' }]);
});

for (const [path, expected] of [['/rides/' + rideId, rideTitle], ['/rent/bikes/' + rentalId, rentalTitle]]) {
  test('sign-in returns to the exact protected share ' + path.split('/')[1], async ({ page }) => {
    const requests = await install(page);
    await page.goto(path);
    await expect(page).toHaveURL(url => url.pathname === path);
    await expect(page.getByText(expected, { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign in to continue', exact: true }).click();
    expect(requests.details).toEqual([]);
    await login(page);
    await expect(page).toHaveURL(url => url.pathname === path);
    await expect(page.getByRole('heading', { name: expected, exact: true })).toBeVisible();
    expect(requests.details).toContainEqual({ path, authorization: 'Bearer fresh-link-token' });
    expect(requests.writes).toEqual([]);
  });
}

test('a shared invite keeps its exact case and still asks for confirmation after login', async ({ page }) => {
  const requests = await install(page);
  await page.goto('/join/' + code);
  await expect(page.getByRole('textbox', { name: 'Ride code', exact: true })).toHaveValue(code);
  await page.getByText('Continue to ride in browser', { exact: true }).click();
  await login(page);
  await expect(page.getByRole('heading', { name: rideTitle, exact: true })).toBeVisible();
  expect(requests.writes).toEqual([]);
  await page.getByRole('button', { name: 'Confirm & Join' }).click();
  await expect.poll(() => requests.writes).toEqual([{ path: '/rides/join-by-code/' + code, authorization: 'Bearer fresh-link-token' }]);
});

test('missing and private shared event links respond without disclosing private fixture details', async ({ page }) => {
  const requests = await install(page);
  for (const id of [privateId, removedId]) {
    await page.goto('/events/' + id);
    await expect(page.getByRole('heading', { name: 'Event unavailable' })).toBeVisible();
    await expect(page).toHaveURL(url => url.pathname === '/events/' + id);
    await expect(page.getByText('Private fixture venue must never appear')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Back to Events' })).toBeVisible();
  }
  expect(requests.writes).toEqual([]);
});
