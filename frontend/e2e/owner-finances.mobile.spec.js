import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileBooking } from './fixtures/mobile';

test('owner can reconcile all-time balances with bookings and see a newly confirmed request', async ({ page }) => {
  await installMobileFixtures(page);
  const rows = [
    ['Returned', 'COMPLETED', 'UNPAID', 1200.5, '₹1,200.50', '₹1,200.50'],
    ['On hire', 'ACTIVE', 'PAID', 1000, '₹1,000', '₹0'],
    ['Failed payment', 'CONFIRMED', 'FAILED', 345.25, '₹345.25', '₹345.25'],
    ['Refund flag', 'CONFIRMED', 'REFUNDED', 200, '₹200', '₹0'],
    ['Payment pending', 'CONFIRMED', 'PENDING', 300, '₹300', '₹300'],
    ['Withdrawn', 'CANCELLED', 'PAID', 700, '₹0', '₹0'],
    ['Expired request', 'EXPIRED', 'UNPAID', 400, '₹0', '₹0'],
    ['New request', 'PENDING', 'UNPAID', 500, '₹0', '₹0'],
  ];
  const bookings = rows.map(([bikeTitle, status, paymentStatus, totalAmount], index) => ({
    ...mobileBooking, bikeTitle, status, paymentStatus, totalAmount, currency: 'INR',
    id: 'finance-' + index, startTime: '2099-10-01T10:00:00Z', endTime: '2099-10-02T10:00:00Z',
  }));
  const summary = {
    currency: 'INR', bookedValue: 3045.75, outstandingAmount: 1845.75,
    collectedAmount: null, refundedAmount: null, payoutAmount: null,
  };
  await page.route('**/rent/owner/dashboard', route => route.fulfill({ json: {
    financialSummary: summary, overview: { totalRevenue: 98765 }, bikePerformance: [],
    upcomingBookings: [], activeRentals: [], alerts: [],
  } }));
  await page.route('**/rent/owner/analytics', route => route.fulfill({ json: {
    financialSummary: summary, totalRevenue: 98765, paidRevenue: 88888, bookingsByStatus: {},
  } }));
  await page.route('**/rent/owner/bookings*', route => {
    const status = new URL(route.request().url()).searchParams.get('status');
    return route.fulfill({ json: bookings.filter(b => !status || b.status === status) });
  });
  const requested = bookings[bookings.length - 1];
  await page.route('**/rent/bookings/' + requested.id + '/status?status=CONFIRMED', async route => {
    expect(route.request().method()).toBe('PATCH');
    requested.status = 'CONFIRMED';
    summary.bookedValue += requested.totalAmount;
    summary.outstandingAmount += requested.totalAmount;
    await route.fulfill({ status: 200, body: '' });
  });

  function amount(scope, label) {
    return scope.getByText(label, { exact: true }).locator('..').locator('dd');
  }
  const finances = page.getByRole('region', { name: 'Booking finances' });
  async function expectSummary(booked, due) {
    await expect(amount(finances, 'Booked value').locator('strong')).toHaveText(booked);
    await expect(amount(finances, 'Outstanding amount').locator('strong')).toHaveText(due);
    for (const label of ['Collected payments', 'Refunds', 'Payouts']) {
      await expect(amount(finances, label).locator('strong')).toHaveText('Unavailable');
    }
  }

  await page.goto('/rental-owner/dashboard');
  await expectSummary('₹3,045.75', '₹1,845.75');
  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  await expectSummary('₹3,045.75', '₹1,845.75');
  await finances.getByRole('link', { name: 'View booking ledger' }).click();
  for (const [bikeTitle, , , , booked, due] of rows) {
    const booking = page.getByRole('article', { name: bikeTitle, exact: true });
    await expect(amount(booking, 'Booked value')).toHaveText(booked);
    await expect(amount(booking, 'Outstanding amount')).toHaveText(due);
  }
  await page.getByRole('button', { name: 'Expired', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article', { name: 'Expired request' })).toBeVisible();

  await page.getByRole('button', { name: 'Pending Requests', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm Booking', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No bookings found' })).toBeVisible();
  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  await expectSummary('₹3,545.75', '₹2,345.75');
});
