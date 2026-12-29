import { randomUUID } from 'node:crypto';
import { test, expect, request as playwrightRequest } from './fixtures/test';

const gatewayURL = process.env.PLAYWRIGHT_GATEWAY_URL || 'http://localhost:8001';
const otpURL = process.env.RIDERSYNC_E2E_OTP_URL;
const password = 'RiderSyncTestPassword123!';

// This workflow uses real services and a disposable database. The OTP reader
// must point at a test-only inbox or fixture gateway, never a production API.
test.describe('Full E2E Flow', () => {
  test.skip(!process.env.RIDERSYNC_LIVE_E2E, 'Requires isolated live services and a test OTP inbox. Set RIDERSYNC_LIVE_E2E=1 to run.');

  test('Complete Flow', async ({ page }) => {
    test.setTimeout(180000);
    page.setDefaultTimeout(15000);
    page.setDefaultNavigationTimeout(20000);
    expect(otpURL, 'Configure RIDERSYNC_E2E_OTP_URL for the isolated test inbox').toBeTruthy();
    const api = await playwrightRequest.newContext({ baseURL: gatewayURL });
    const email = `ridersync-e2e-${randomUUID()}@example.com`;
    let ownerToken;
    let ride;
    let event;
    let listing;
    let booking;
    let renter;
    const auth = token => ({ Authorization: `Bearer ${token}` });
    async function json(response) {
      await expect(response).toBeOK();
      return response.json();
    }
    async function codeFor(address) {
      let code;
      await expect.poll(async () => {
        const response = await api.get(`${otpURL}?email=${encodeURIComponent(address)}`);
        code = response.ok() ? (await response.json()).otp : '';
        return code;
      }, { message: 'Read the actual queued verification code from the test inbox' }).toMatch(/^\d{6}$/);
      return code;
    }
    try {
      await page.addInitScript(() => localStorage.setItem('ridersync_storage_consent', JSON.stringify({
        value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
      })));
      await test.step('Register and verify using the real queued OTP', async () => {
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Start riding', exact: true }).click();
        await page.getByText('Register Now', { exact: true }).click();
        await page.getByPlaceholder('Enter your full name').fill('Live Test Rider');
        await page.getByPlaceholder('Enter your email address').fill(email);
        await page.getByLabel('Password', { exact: true }).fill(password);
        await page.getByRole('button', { name: 'Create Rider Account' }).click();
        const input = page.getByPlaceholder('------');
        await expect(input).toBeVisible();
        await input.fill(await codeFor(email));
        await page.getByRole('button', { name: /Verify/ }).click();
        await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_token'))).toBeTruthy();
        ownerToken = await page.evaluate(() => localStorage.getItem('ridersync_token'));
        const me = await json(await api.get('/api/v1/users/me', { headers: auth(ownerToken) }));
        expect(me.email).toBe(email);
        expect(me.is_verified).toBe(true);
      });
      await test.step('Save a profile and confirm it survives a real reload', async () => {
        await page.goto('/profile', { waitUntil: 'domcontentloaded' });
        await page.getByLabel('Full Name').fill('Verified Live Rider');
        await page.getByLabel('Phone Number').fill('+919876543210');
        await page.getByLabel('Address', { exact: true }).fill('Test Depot Kochi');
        await page.getByRole('button', { name: 'Save Profile Changes' }).click();
        await expect(page.getByText('Profile updated successfully.')).toBeVisible();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.getByLabel('Full Name')).toHaveValue('Verified Live Rider');
      });
      await test.step('Sign out and sign in with the verified account', async () => {
        await page.getByRole('button', { name: /^Account menu,/ }).click();
        await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
        await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_token'))).toBeNull();
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Start riding', exact: true }).click();
        await page.getByPlaceholder('Enter your username or email').fill(email);
        await page.getByPlaceholder('Enter your password', { exact: true }).fill(password);
        await page.getByRole('button', { name: 'Login to RiderSync' }).click();
        await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_token'))).toBeTruthy();
        ownerToken = await page.evaluate(() => localStorage.getItem('ridersync_token'));
      });
      await test.step('Create a real ride and display its persisted details', async () => {
        ride = await json(await api.post('/api/v1/rides', { headers: auth(ownerToken), data: {
          title: 'Live E2E Kochi Ride', description: 'Isolated test ride', privacy: 'PUBLIC', vehicle_profile: 'motorcycle',
          start_location_name: 'Kochi', end_location_name: 'Munnar', scheduled_at: new Date(Date.now() + 86400000).toISOString(),
          waypoints: [
            { sequence_order: 0, location_name: 'Kochi', latitude: 9.93, longitude: 76.26 },
            { sequence_order: 1, location_name: 'Munnar', latitude: 10.08, longitude: 77.06 },
          ],
        } }));
        await page.goto(`/rides/${ride.id}`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('dialog', { name: ride.title, exact: true })).toBeVisible();
        await page.screenshot({ path: test.info().outputPath('live-ride.png') });
      });
      await test.step('A second verified rider joins and leaves without owning the ride', async () => {
        const renterEmail = `ridersync-renter-${randomUUID()}@example.com`;
        await expect(await api.post('/api/v1/auth/register', { data: { email: renterEmail, password, full_name: 'Live Test Renter' } })).toBeOK();
        await expect(await api.post('/api/v1/auth/verify-otp', { data: { email: renterEmail, otp: await codeFor(renterEmail) } })).toBeOK();
        renter = await json(await api.post('/api/v1/auth/login', { data: { email: renterEmail, password } }));
        const joined = await json(await api.post(`/api/v1/rides/${ride.id}/join`, { headers: auth(renter.access_token) }));
        expect(joined.status).toMatch(/ACCEPTED|PENDING/);
        const denied = await api.delete(`/api/v1/rides/${ride.id}`, { headers: auth(renter.access_token) });
        expect(denied.status()).toBe(403);
        await expect(await api.post(`/api/v1/rides/${ride.id}/leave`, { headers: auth(renter.access_token) })).toBeOK();
        const members = await json(await api.get(`/api/v1/rides/${ride.id}/participants`, { headers: auth(ownerToken) }));
        expect(members.some(p => p.user_id === renter.user.id && p.status === 'ACCEPTED')).toBe(false);
      });
      await test.step('Create an event and read it through the browser', async () => {
        event = await json(await api.post('/api/v1/events', { headers: auth(ownerToken), data: {
          title: 'Live E2E Riders Meetup', description: 'A real event created in the isolated test database.', event_type: 'MEETUP',
          start_at: new Date(Date.now() + 172800000).toISOString(), location_name: 'Test Riders Cafe',
          latitude: 9.93, longitude: 76.26, city: 'Kochi', country: 'India', capacity: 10, visibility: 'PUBLIC', is_paid: false,
        } }));
        await page.goto(`/events/${event.id}`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('heading', { name: 'Live E2E Riders Meetup', exact: true })).toBeVisible();
      });
      await test.step('Onboard an agency and publish an actual bike listing', async () => {
        const agency = await json(await api.post('/api/v1/rent/agencies', { headers: auth(ownerToken), data: {
          name: 'Live E2E Rentals', contactInfo: email, address: 'Test Kochi Depot', latitude: 9.93, longitude: 76.26,
          licenseNumber: 'TEST-LICENCE', licensingAuthority: 'Test Authority', licenseValidUntil: '2030-12-31',
        } }));
        await expect(await api.post('/api/v1/rent/owner/onboard', { headers: auth(ownerToken), data: { businessName: agency.name, email, phone: '+919876543210' } })).toBeOK();
        listing = await json(await api.post('/api/v1/rent/bikes', { headers: auth(ownerToken), data: {
          motorcycleId: randomUUID(), agencyId: agency.id, listingType: 'AGENCY', make: 'Yamaha', model: 'MT-09', year: 2026,
          dailyPrice: 1500, hourlyPrice: 200, hasRentalPermission: true, latitude: 9.93, longitude: 76.26,
        } }));
        await page.goto('/rental-owner/dashboard', { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('heading', { name: 'Owner Command Center' })).toBeVisible();
        await page.goto(`/rent/bikes/${listing.id}`, { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('heading', { name: listing.bikeTitle, exact: true })).toBeVisible();
      });
      await test.step('A different rider books the listing and the owner confirms it', async () => {
        const bookingStart = Date.now() + 259200000;
        booking = await json(await api.post('/api/v1/rent/bookings', { headers: { ...auth(renter.access_token), 'Idempotency-Key': randomUUID() }, data: {
          listingId: listing.id, startTime: new Date(bookingStart).toISOString(), endTime: new Date(bookingStart + 86400000).toISOString(), pricingUnit: 'DAILY',
        } }));
        expect(booking.status).toBe('PENDING');
        expect(Number(booking.totalAmount)).toBe(1500);
        await expect(await api.patch(`/api/v1/rent/bookings/${booking.id}/status?status=CONFIRMED`, { headers: auth(ownerToken) })).toBeOK();
        const bookings = await json(await api.get('/api/v1/rent/bookings/me', { headers: auth(renter.access_token) }));
        expect(bookings.find(b => b.id === booking.id).status).toBe('CONFIRMED');
        await expect(await api.patch(`/api/v1/rent/bookings/${booking.id}/status?status=CANCELLED`, { headers: auth(renter.access_token) })).toBeOK();
      });
      await test.step('Clean up the created ride and event', async () => {
        await expect(await api.delete(`/api/v1/events/${event.id}`, { headers: auth(ownerToken) })).toBeOK();
        await expect(await api.delete(`/api/v1/rides/${ride.id}`, { headers: auth(ownerToken) })).toBeOK();
      });
    } finally {
      await api.dispose();
    }
  });
});
