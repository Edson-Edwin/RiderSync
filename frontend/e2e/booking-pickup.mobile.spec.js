import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileBooking, mobileUser } from './fixtures/mobile';

const reservation = {
  ...mobileBooking,
  bikeTitle: 'Royal Enfield Hunter 350',
  agencyName: 'Kochi Wheels',
  renterName: 'Nila Kumar',
  pickupAddress: '12 Harbour Road, Kochi',
  pickupInstructions: 'Collect the key at desk 3.',
  pickupContact: '+91 98765 43210 or desk@example.com',
  rentalTerms: 'Bring your driving licence.',
  historicalDetailsAvailable: true,
  canCancel: true,
  statusHistory: [
    { status: 'PENDING', changedAt: '2026-11-01T10:00:00Z' },
    { status: 'CONFIRMED', changedAt: '2026-11-02T10:00:00Z' },
  ],
};

test('riders can distinguish two bookings, reopen the pickup details and cancel the right one', async ({ page }) => {
  await installMobileFixtures(page);
  let booking = { ...reservation };
  const second = { ...booking, bikeTitle: 'Honda CB350', id: 'booking-two' };
  await page.route('**/api/v1/rent/bookings/me', route => route.fulfill({ json: [second, booking] }));
  await page.route('**/api/v1/rent/bookings/booking-one', route => route.fulfill({ json: booking }));
  await page.route('**/api/v1/rent/bookings/booking-one/status?status=CANCELLED', route => {
    expect(route.request().method()).toBe('PATCH');
    booking = { ...booking, status: 'CANCELLED', canCancel: false,
      statusHistory: [...booking.statusHistory, { status: 'CANCELLED', changedAt: '2026-11-03T12:00:00Z' }] };
    return route.fulfill({ status: 200, body: '' });
  });
  await page.goto('/rent/bookings');
  await expect(page.getByRole('heading', { name: second.bikeTitle })).toBeVisible();
  const card = page.locator('.glass-panel').filter({ has: page.getByRole('heading', { name: booking.bikeTitle }) });
  await expect(card.getByText(booking.agencyName)).toBeVisible();
  await expect(card.getByText(booking.id, { exact: true })).toBeVisible();
  await card.getByRole('link', { name: 'View booking details' }).click();
  await expect(page).toHaveURL(/\/rent\/bookings\/booking-one$/);
  await page.reload();
  const pickup = page.getByRole('region', { name: 'Pickup details' });
  await expect(pickup.getByText(booking.pickupAddress)).toBeVisible();
  await expect(pickup.getByText(booking.pickupInstructions)).toBeVisible();
  await expect(pickup.getByRole('link', { name: 'Call pickup contact' })).toHaveAttribute('href', 'tel:+919876543210');
  await expect(pickup.getByRole('link', { name: 'Email pickup contact' })).toHaveAttribute('href', 'mailto:desk@example.com');
  await expect(page.getByText(booking.rentalTerms)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel Booking' }).click();
  const confirm = page.getByRole('dialog', { name: 'Cancel this booking?' });
  await expect(confirm.getByText(booking.id)).toBeVisible();
  await confirm.getByRole('button', { name: 'Keep booking' }).click();
  expect(booking.status).toBe('CONFIRMED');
  await page.getByRole('button', { name: 'Cancel Booking' }).click();
  await confirm.getByRole('button', { name: 'Confirm cancellation' }).click();
  const history = page.getByRole('region', { name: 'Status history' });
  await expect(history.getByRole('listitem')).toHaveCount(3);
  await page.reload();
  await expect(history.getByRole('listitem').last()).toContainText('CANCELLED');
  await expect(page.getByRole('button', { name: 'Cancel Booking' })).toHaveCount(0);
});

test('owner ledger identifies the pickup name and earlier bookings report missing information', async ({ page }) => {
  await installMobileFixtures(page);
  await page.route('**/api/v1/rent/owner/bookings*', route => route.fulfill({ json: [reservation] }));
  const old = { ...reservation, historicalDetailsAvailable: false, pickupAddress: null, pickupContact: null,
    pickupInstructions: null, rentalTerms: null, statusHistory: [{ status: 'CONFIRMED', changedAt: null }] };
  await page.route('**/api/v1/rent/bookings/booking-one', route => route.fulfill({ json: old }));
  await page.goto('/rental-owner/bookings');
  await expect(page.getByText(reservation.renterName, { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'View booking details' }).click();
  await expect(page).toHaveURL(/\/rental-owner\/bookings\/booking-one$/);
  await expect(page.getByText(/This booking predates saved pickup details/)).toBeVisible();
  await expect(page.getByText('Pickup address unavailable')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Contact RiderSync support' })).toHaveAttribute('href', '/support');
  const history = page.getByRole('region', { name: 'Status history' });
  await expect(history.getByRole('listitem')).toHaveText('CONFIRMED');
  await expect(history.locator('time')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Call pickup contact' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Contact RiderSync support' }).click();
  await expect(page.getByLabel('Link to a RiderSync record (optional)')).toHaveValue('BOOKING');
  await expect(page.getByLabel('Booking ID')).toHaveValue(old.id);
});

test('an unavailable booking reveals no pickup information on a direct visit', async ({ page }) => {
  await installMobileFixtures(page);
  await page.route('**/api/v1/rent/bookings/booking-one', route => route.fulfill({ status: 404, json: { message: 'Booking unavailable' } }));
  await page.goto('/rent/bookings/booking-one');
  await expect(page.getByRole('heading', { name: 'Booking details unavailable' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Pickup details' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back to My Rentals' })).toBeVisible();
});

test('a signed-out rider can reopen a saved booking link and return to it after sign-in', async ({ page }) => {
  const detailRequests = [];
  await page.addInitScript(() => localStorage.setItem('ridersync_storage_consent', JSON.stringify({
    value: { necessary: true, preferences: false }, version: '1', updatedAt: new Date().toISOString(),
  })));
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    let json = [];
    if (path === '/auth/login') json = { access_token: 'renter-test-token', user: mobileUser };
    if (path === '/users/me') json = mobileUser;
    if (path === '/rent/bookings/booking-one') {
      detailRequests.push(route.request().headers().authorization);
      json = reservation;
    }
    return route.fulfill({ json });
  });
  await page.goto('/rent/bookings/booking-one');
  const account = page.getByRole('dialog', { name: 'RiderSync account' });
  await expect(account).toBeVisible();
  expect(detailRequests).toEqual([]);
  await account.getByPlaceholder('Enter your username or email').fill('rider@example.com');
  await account.getByPlaceholder('Enter your password').fill('TestPassword!123');
  await account.getByRole('button', { name: 'Login to RiderSync' }).click();
  await expect(page).toHaveURL(/\/rent\/bookings\/booking-one$/);
  await expect(page.getByRole('heading', { name: reservation.bikeTitle })).toBeVisible();
  expect(detailRequests).toContain('Bearer renter-test-token');
});
