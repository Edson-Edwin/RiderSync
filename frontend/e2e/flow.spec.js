import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test as base, expect } from '@playwright/test';

const localState = new URL('../../mobile/build/local-device-backend/state.json', import.meta.url);
const day = 24 * 60 * 60 * 1000;

function loopbackOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Real-service E2E requires an HTTP loopback origin.');
  }
  return url.origin;
}

function fixtureCall(request, origin) {
  return async (path, { token, data, method, headers, statuses = [200, 201, 204] } = {}) => {
    const response = await request.fetch(origin + path, {
      method, data, maxRedirects: 0, timeout: 10000,
      headers: { ...headers, ...(token && { Authorization: 'Bearer ' + token }) },
    });
    expect(statuses, (method || 'GET') + ' ' + path).toContain(response.status());
    return response;
  };
}

async function login(page, account) {
  const dialog = page.getByRole('dialog', { name: 'RiderSync account' });
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder('Enter your username or email').fill(account.email);
  await dialog.getByPlaceholder('Enter your password').fill(account.password);
  await dialog.getByRole('button', { name: 'Login to RiderSync' }).click();
  await expect(dialog).toBeHidden();
}

const test = base.extend({
  live: async ({ request, baseURL, context }, use) => {
    const webOrigin = loopbackOrigin(baseURL);
    const state = JSON.parse(await readFile(process.env.RIDERSYNC_LIVE_E2E_STATE || localState, 'utf8'));
    const gateway = fixtureCall(request, loopbackOrigin(state.urls.gateway));
    const mail = fixtureCall(request, loopbackOrigin(state.urls.fixture));
    if (!/^rs-mobile-device-[0-9a-f]{8}$/.test(state.prefix) || !state.rentals?.owner_lifecycle_verified) {
      throw new Error('Start the seeded disposable stack with mobile/tool/local_device_backend.py up.');
    }
    const accounts = state.seed.accounts;
    expect(Object.values(accounts).every(account => account.email.endsWith('@mobile.test'))).toBe(true);
    expect(await (await gateway('/health')).json()).toEqual({ local: true });

    // A unique seeded resource verifies that the frontend proxy uses this stack.
    const web = fixtureCall(request, webOrigin);
    const seedEvent = state.seed.event_ids[0];
    expect(await (await web('/api/v1/events/' + seedEvent)).json()).toMatchObject({ id: seedEvent });
    await context.route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      return origin === webOrigin ? route.continue() : route.abort('blockedbyclient');
    });
    await context.addInitScript(() => localStorage.setItem('ridersync_storage_consent', JSON.stringify({
      value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
    })));
    const session = async account => {
      const response = await gateway('/api/v1/auth/login', {
        method: 'POST', data: { email: account.email, password: account.password },
      });
      const result = await response.json();
      expect(result.user.id).toBe(account.user_id);
      return result.access_token;
    };
    await use({ gateway, mail, accounts, rentals: state.rentals, session });
  },
});

test.skip(process.env.RIDERSYNC_LIVE_E2E !== '1',
  'Requires a seeded isolated RiderSync gateway and same-origin frontend proxy. Set RIDERSYNC_LIVE_E2E=1.');
test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
test.setTimeout(90000);

test('registration returns to the shared event and the waitlist survives refresh and promotes', async ({ page, live }) => {
  const token = await live.session(live.accounts.owner);
  const title = 'Kochi workshop ' + randomUUID().slice(0, 8);
  const event = await (await live.gateway('/api/v1/events', { method: 'POST', token, data: {
    title, description: 'Disposable workshop for browser verification.',
    event_type: 'MEETUP', start_at: new Date(Date.now() + 4 * day).toISOString(),
    location_name: 'Kochi workshop', latitude: 9.9, longitude: 76.2, capacity: 1, is_paid: false,
  } })).json();
  const path = '/events/' + event.id;
  const rsvpPath = '/api/v1' + path + '/rsvp';
  const firstRsvp = await live.gateway(rsvpPath, { method: 'POST', token, data: {} });
  expect(await firstRsvp.json()).toMatchObject({ status: 'GOING' });

  await page.goto(path);
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign in to join waitlist' }).click();
  const dialog = page.getByRole('dialog', { name: 'RiderSync account' });
  const email = 'playwright-' + randomUUID().slice(0, 12) + '@mobile.test';
  const password = 'Pilot9!' + randomUUID();
  await dialog.getByText('Register Now', { exact: true }).click();
  await dialog.getByPlaceholder('Enter your full name').fill("Élodie O'Neill");
  await dialog.getByPlaceholder('Enter your email address').fill(email);
  await dialog.getByLabel('Password', { exact: true }).fill(password);
  await dialog.getByRole('button', { name: 'Create Rider Account' }).click();
  const codeInput = dialog.getByPlaceholder('------');
  await expect(codeInput).toBeVisible();
  let code;
  await expect.poll(async () => {
    const messages = await (await live.mail('/')).json();
    const message = messages.find(item => item.to.some(person => person.email === email)
      && /verification/i.test(item.subject));
    code = message?.textContent.match(/\b\d{6}\b/)?.[0];
    return Boolean(code);
  }, { timeout: 45000, message: 'The isolated mail sink should receive this registration code' }).toBe(true);
  await codeInput.fill(code);
  await dialog.getByRole('button', { name: 'Verify OTP' }).click();
  await expect(page).toHaveURL(/\/setup-profile$/);
  await page.getByRole('button', { name: 'Continue to shared link' }).click();
  await expect(page).toHaveURL(url => url.pathname === path);

  await page.getByRole('button', { name: 'Join waitlist', exact: true }).click();
  await expect(page.getByText('You are on the waitlist.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Leave waitlist' })).toBeEnabled();
  await live.gateway(rsvpPath, { method: 'DELETE', token });
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: /(?:your place is confirmed|your registration is confirmed)/i })).toBeVisible();

  await live.gateway('/api/v1' + path, { method: 'PATCH', token, data: { status: 'CANCELLED' } });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Event cancelled', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Join Event|Join waitlist|Joined · Leave/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /view on google maps/i })).toHaveCount(0);
});

test('a friend accepts a private invitation and regains the same ride after refresh', async ({ page, live }) => {
  const owner = await live.session(live.accounts.owner);
  const rider = await live.session(live.accounts.rider);
  const title = 'Friends-only coastal ride ' + randomUUID().slice(0, 8);
  const ride = await (await live.gateway('/api/v1/rides', { method: 'POST', token: owner, data: {
    title, description: 'Disposable private browser test ride.', privacy: 'PRIVATE', vehicle_profile: 'motorcycle',
    scheduled_at: new Date(Date.now() + 3 * day).toISOString(),
    waypoints: [
      { sequence_order: 0, location_name: 'Local departure', latitude: 9, longitude: 76 },
      { sequence_order: 1, location_name: 'Private regroup stop', latitude: 9.01, longitude: 76.01 },
    ],
  } })).json();
  const path = '/rides/' + ride.id;
  const apiPath = '/api/v1' + path;
  await live.gateway(apiPath, { token: rider, statuses: [403] });
  await live.gateway(apiPath + '/invite', { method: 'POST', token: owner, data: { email: live.accounts.rider.email } });

  await page.goto(path);
  await expect(page.getByRole('dialog', { name: title, exact: true })).toHaveCount(0);
  await expect(page.getByText('Private regroup stop', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in to continue', exact: true }).click();
  const denied = page.waitForResponse(response => new URL(response.url()).pathname === apiPath
    && response.request().method() === 'GET');
  await login(page, live.accounts.rider);
  await expect(page).toHaveURL(url => url.pathname === path);
  expect((await denied).status()).toBe(403);
  await expect(page.getByText('Private regroup stop', { exact: true })).toHaveCount(0);
  await page.goto('/rides?invitation=' + ride.id);
  await expect(page.getByRole('heading', { name: 'Invitations and join requests' })).toBeVisible();
  await page.getByRole('button', { name: 'Accept ' + title, exact: true }).click();
  await expect(page.getByText('Ride invitation accepted.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'View ride', exact: true }).click();
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible();
  expect(await (await live.gateway(apiPath + '/membership', { token: rider })).json()).toMatchObject({ member: true });

  await page.getByRole('link', { name: 'Ride group chat', exact: true }).click();
  await expect(page.getByText(/members · Live updates/)).toBeVisible();
  const message = 'Meet at the regroup stop ' + randomUUID().slice(0, 8);
  await live.gateway('/api/v1/chat/messages', {
    token: owner, method: 'POST', headers: { 'Idempotency-Key': randomUUID() },
    data: { ride_id: ride.id, content: message },
  });
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
});

test('a rider signs in on a real unpaid booking receipt and cancellation survives refresh', async ({ page, live }) => {
  const rider = await live.session(live.accounts.rider);
  const start = Date.now() + 3 * day;
  const booking = await (await live.gateway('/api/v1/rent/bookings', {
    method: 'POST', token: rider, headers: { 'Idempotency-Key': randomUUID() },
    data: { listingId: live.rentals.listing_ids[0], pricingUnit: 'DAILY',
      startTime: new Date(start).toISOString(), endTime: new Date(start + day).toISOString() },
  })).json();
  const path = '/rent/bookings/' + booking.id;
  expect(booking).toMatchObject({ status: 'PENDING', paymentStatus: 'UNPAID', currency: 'INR' });
  await live.gateway('/api/v1' + path, { statuses: [401] });

  await page.goto(path);
  await expect(page.getByRole('region', { name: 'Pickup details' })).toHaveCount(0);
  await login(page, live.accounts.rider);
  await expect(page).toHaveURL(url => url.pathname === path);
  await expect(page.getByRole('heading', { name: 'Honda CB350', exact: true })).toBeVisible();
  const reservation = page.getByRole('region', { name: 'Reservation', exact: true });
  await expect(reservation.getByText('UNPAID', { exact: true })).toBeVisible();
  await expect(reservation.getByText('PENDING', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Pickup details' }).getByRole('link', { name: 'Call pickup contact' }))
    .toHaveAttribute('href', 'tel:+919000000003');
  await page.getByRole('button', { name: 'Cancel Booking' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Cancel this booking?' });
  await expect(confirmation.getByText(booking.id, { exact: true })).toBeVisible();
  await confirmation.getByRole('button', { name: 'Confirm cancellation' }).click();
  await expect(reservation.getByText('CANCELLED', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Status history' }).getByRole('listitem').last()).toContainText('CANCELLED');
  await expect(page.getByRole('button', { name: 'Cancel Booking' })).toHaveCount(0);
});

test('a club confirms a voted plan and sends a standard private ride invitation', async ({ page, live }) => {
  const owner = await live.session(live.accounts.owner);
  const rider = await live.session(live.accounts.rider);
  const name = 'Kochi club ' + randomUUID().slice(0, 8);
  const clubs = '/api/v1/rides/clubs';
  const club = await (await live.gateway(clubs, {
    token: owner, method: 'POST', data: { name, request_id: randomUUID() },
  })).json();
  const clubPath = clubs + '/' + club.id;
  await live.gateway(clubPath + '/invites', {
    token: owner, method: 'POST', data: { email: live.accounts.rider.email },
  });
  await live.gateway(clubPath + '/membership/accept', { token: rider, method: 'POST' });

  const departure = Math.floor((Date.now() + 4 * day) / 60000) * 60000;
  const indiaTime = timestamp => new Date(timestamp + 330 * 60000).toISOString().slice(0, 16);
  const rideTitle = 'Coastal ride ' + randomUUID().slice(0, 8);
  const ride = await (await live.gateway('/api/v1/rides', { token: owner, method: 'POST', data: {
    title: rideTitle, description: 'Disposable club plan verification.', privacy: 'PRIVATE',
    vehicle_profile: 'motorcycle', scheduled_at: new Date(departure).toISOString(),
    waypoints: [
      { sequence_order: 0, location_name: 'Coastal meeting point', latitude: 9, longitude: 76 },
      { sequence_order: 1, location_name: 'Breakfast stop', latitude: 9.01, longitude: 76.01 },
    ],
  } })).json();

  await page.goto('/clubs/' + club.id);
  await page.getByRole('button', { name: 'Sign in to request membership' }).click();
  await login(page, live.accounts.owner);
  await page.getByRole('button', { name: 'Show ride polls' }).click();
  await page.getByRole('button', { name: 'New ride poll' }).click();
  const pollTitle = 'Plan our breakfast ride';
  await page.getByLabel('Poll title').fill(pollTitle);
  await page.getByLabel('Voting deadline (India time)').fill(indiaTime(departure - day));
  await page.getByLabel('Departure 1 (India time)').fill(indiaTime(departure));
  await page.getByLabel('Departure 2 (India time)').fill(indiaTime(departure + day));
  await page.getByLabel('Route 1', { exact: true }).fill('Coastal loop');
  await page.getByLabel('Route 2', { exact: true }).fill('Hill route');
  const opened = page.waitForResponse(response => new URL(response.url()).pathname === clubPath + '/polls'
    && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Open voting' }).click();
  const submission = await opened;
  expect(submission.ok()).toBe(true);
  const { poll } = await submission.json();
  await expect(page.getByRole('heading', { name: pollTitle, exact: true })).toBeVisible();
  const pollPath = clubPath + '/polls/' + poll.id;
  const vote = await live.gateway(pollPath + '/response', { token: rider, method: 'PUT', data: {
    decision: 'VOTE', available_departures: [0], route_choice: 0,
  } });
  expect(await vote.json()).toMatchObject({ responded: 1, missing: [], route_votes: [1, 0] });

  await page.getByRole('button', { name: pollTitle, exact: true }).click();
  await page.getByRole('button', { name: pollTitle, exact: true }).click();
  await expect(page.getByText('Coastal loop · 1 votes', { exact: true })).toBeVisible();
  await page.getByLabel('Final departure').selectOption('0');
  await page.getByLabel('Final route').selectOption('0');
  await page.getByLabel('Published private ride').selectOption({ label: rideTitle });
  await page.getByRole('button', { name: 'Confirm plan and invite riders' }).click();
  await expect(page.getByRole('heading', { name: 'Confirmed plan' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'View confirmed ride' })).toHaveAttribute('href', '/rides/' + ride.id);
  const confirmed = await (await live.gateway(pollPath, { token: rider })).json();
  expect(confirmed).toMatchObject({ poll: { status: 'CONFIRMED' }, ride_id: null, my_ride_status: 'INVITED' });
  const invitations = await (await live.gateway('/api/v1/rides/invitations/me', { token: rider })).json();
  expect(invitations.filter(invitation => invitation.ride_id === ride.id)).toHaveLength(1);
});
