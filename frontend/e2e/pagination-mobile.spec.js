import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser, mobileRide, mobileEvent, mobileListing, mobileBooking } from './fixtures/mobile';

test.use({ viewport: { width: 320, height: 844 }, hasTouch: true,
  geolocation: { latitude: 9.93, longitude: 76.26 }, permissions: ['geolocation'] });

const records = (count, make) => Array.from({ length: count }, (_, i) => make(i + 1));
function response(url, items, defaultSize = 24) {
  const page = Number(url.searchParams.get('page') || 0);
  const size = Number(url.searchParams.get('limit') || defaultSize);
  return { data: items.slice(page * size, (page + 1) * size), total: items.length,
    total_pages: Math.ceil(items.length / size), has_more: (page + 1) * size < items.length };
}
const nav = (page, label) => page.getByRole('navigation', { name: label, exact: true });

test('ride pages use real server bounds and reset search and tabs to the first page', async ({ page }) => {
  await installMobileFixtures(page);
  const requests = [];
  await page.route('**/api/v1/rides?**', route => {
    const url = new URL(route.request().url()); requests.push(url);
    let items = records(49, n => ({ ...mobileRide, id: `r-${n}`, creator_id: 'another-user', title: `Paged ride ${n}` }));
    if (url.searchParams.get('search')) items = items.filter(r => r.title.includes(url.searchParams.get('search')));
    if (url.searchParams.get('view') === 'history') items = [];
    const result = { ...response(url, items), joined_ids: ['r-25'] };
    // This joined ride is outside the independent "my rides" page.
    return route.fulfill({ json: url.searchParams.get('paginate') ? result : [] });
  });
  await page.goto('/rides');
  const pager = nav(page, 'Ride pages');
  await expect(pager.getByLabel('Previous page')).toBeDisabled();
  await pager.getByLabel('Page 2', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Paged ride 25', exact: true })).toBeInViewport();
  await expect(page.locator('.ride-row').filter({ has: page.getByRole('heading', { name: 'Paged ride 25', exact: true }) }).getByRole('button', { name: 'VIEW', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paged ride 1', exact: true })).toHaveCount(0);
  await pager.getByLabel('Next page').click();
  await expect(page.getByRole('heading', { name: 'Paged ride 49', exact: true })).toBeVisible();
  await expect(pager.getByLabel('Next page')).toBeDisabled();
  await page.getByPlaceholder('Search rides...').fill('ride 49');
  await expect(pager).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Paged ride 49', exact: true })).toBeVisible();
  expect(requests.filter(url => url.searchParams.get('search') === 'ride 49').every(url => url.searchParams.get('page') === '0')).toBe(true);
  await page.getByRole('button', { name: 'Past History', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No rides found' })).toBeVisible();
});

test('event page requests cannot overwrite a newer search', async ({ page }) => {
  await installMobileFixtures(page);
  let release;
  let started = false;
  await page.route('**/api/v1/events?**', async route => {
    const url = new URL(route.request().url());
    let items = records(41, n => ({ ...mobileEvent, id: `e-${n}`, title: `Paged event ${n}`, start_at: '2027-01-15T09:00:00Z' }));
    if (url.searchParams.get('search')) items = items.filter(e => e.title.endsWith('41'));
    if (url.searchParams.get('page') === '1' && !url.searchParams.get('search')) {
      started = true; await new Promise(resolve => { release = resolve; });
    }
    await route.fulfill({ json: response(url, items, 20) }).catch(() => {});
  });
  await page.goto('/events');
  await nav(page, 'Event pages').getByLabel('Page 2', { exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await page.getByPlaceholder('Search events (e.g. tech fest, meetup, charity, music...)').fill('event 41');
  await expect(page.getByRole('heading', { name: 'Paged event 41', exact: true })).toBeVisible();
  release();
  await expect(page.getByRole('heading', { name: 'Paged event 21', exact: true })).toHaveCount(0);
  await expect(nav(page, 'Event pages')).toHaveCount(0);
});

test('rental bike pages keep global sort filters and stop at an exact full last page', async ({ page }) => {
  await installMobileFixtures(page);
  const requests = [];
  await page.route('**/api/v1/rent/bikes/nearby?**', route => {
    const url = new URL(route.request().url()); requests.push(url);
    const items = records(72, n => ({ ...mobileListing, id: `b-${n}`, bikeTitle: `Paged bike ${n}` }));
    return route.fulfill({ json: response(url, items) });
  });
  await page.goto('/rent');
  const pager = nav(page, 'Rental bike pages');
  await pager.getByLabel('Page 3', { exact: true }).click();
  await expect(page.getByText('Paged bike 49', { exact: true }).first()).toBeVisible();
  await expect(pager.getByLabel('Next page')).toBeDisabled();
  await page.getByLabel('Sort by', { exact: true }).selectOption('price_desc');
  await expect(page.getByText('Paged bike 1', { exact: true }).first()).toBeVisible();
  expect(requests.filter(url => url.searchParams.get('sort') === 'price_desc').every(url => url.searchParams.get('page') === '0')).toBe(true);
  await expect(pager.getByLabel('Page 1', { exact: true })).toHaveAttribute('aria-current', 'page');
});

test('agency bikes use the same numbered pages', async ({ page }) => {
  await installMobileFixtures(page);
  await page.route('**/api/v1/rent/agencies/agency-one', route => route.fulfill({ json: { id: 'agency-one', name: 'Touring Rentals' } }));
  await page.route('**/api/v1/rent/agencies/agency-one/bikes?**', route => route.fulfill({
    json: response(new URL(route.request().url()), records(25, n => ({ ...mobileListing, id: `b-${n}`, bikeTitle: `Agency bike ${n}` }))),
  }));
  await page.goto('/rent/agencies/agency-one');
  const pager = nav(page, 'Agency bike pages');
  await pager.getByLabel('Next page').click();
  await expect(page.getByText('Agency bike 25', { exact: true })).toBeVisible();
  await expect(pager.getByLabel('Next page')).toBeDisabled();
});

test('admin pages retain whole-platform stats and clamp after deleting the final row', async ({ page }) => {
  await installMobileFixtures(page);
  let users = records(25, n => ({ ...mobileUser, id: `admin-user-${n}`, email: `rider${n}@example.test`, full_name: `Paged user ${n}`, is_active: true, is_verified: true }));
  await page.route('**/api/v1/admin/users?**', route => route.fulfill({ json: users }));
  await page.route('**/api/v1/admin/users/*', route => { users = users.filter(u => !route.request().url().endsWith(u.id)); return route.fulfill({ status: 204 }); });
  await page.goto('/admin');
  await expect(page.getByText('25', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'User Management' }).click();
  let pager = nav(page, 'Admin user pages');
  await pager.getByLabel('Page 3', { exact: true }).click();
  await expect(page.getByText('Paged user 25', { exact: true })).toBeVisible();
  await page.getByLabel('Delete Paged user 25', { exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Delete this user?', exact: true });
  await expect(confirmation.getByText(/Paged user 25/)).toBeVisible();
  await confirmation.getByRole('button', { name: 'Delete user', exact: true }).click();
  await expect(page.getByText('Paged user 13', { exact: true })).toBeVisible();
  await expect(pager.getByLabel('Page 2', { exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(pager.getByLabel('Next page')).toBeDisabled();
  await expect(page.getByText('Paged user 25', { exact: true })).toHaveCount(0);
});

for (const [path, label, endpoint, make, last] of [
  ['/rent/my-listings', 'My rental listing pages', '/rent/my/listings', n => ({ ...mobileListing, id: `l-${n}`, bikeTitle: `Owned bike ${n}` }), 'Owned bike 25'],
  ['/rental-owner/bikes', 'Fleet pages', '/rent/my/listings', n => ({ ...mobileListing, id: `l-${n}`, bikeTitle: `Owned bike ${n}` }), 'Owned bike 25'],
  ['/rent/bookings', 'My rental booking pages', '/rent/bookings/me', n => ({ ...mobileBooking, id: `booking-${n}`, bikeTitle: `Rental trip ${n}` }), 'Rental trip 25'],
  ['/rental-owner/bookings', 'Owner booking pages', '/rent/owner/bookings', n => ({ ...mobileBooking, id: `booking-${n}`, bikeTitle: `Rental trip ${n}` }), 'Rental trip 25'],
  ['/my-tickets', 'Ticket pages', '/users/me/tickets', n => ({ id: `t-${n}`, event_id: `ticket-event-${n}`, status: 'CONFIRMED', purchase_date: '2026-10-18T09:30:00Z', price_paid: 0, qr_code_hash: `fixture-${n}` }), 'Event ID: ticket-event-25'],
]) {
  test(`${label} paginate complete collections`, async ({ page }) => {
    await installMobileFixtures(page);
    await page.route(`**/api/v1${endpoint}*`, route => route.fulfill({ json: records(25, make) }));
    await page.goto(path);
    const pager = nav(page, label);
    await pager.getByLabel('Page 3', { exact: true }).click();
    await expect(page.getByText(last, { exact: true })).toBeVisible();
    await expect(pager.getByLabel('Next page')).toBeDisabled();
  });
}

test('five-page window stays within a phone viewport and supports reduced-motion keyboard navigation', async ({ page }) => {
  await installMobileFixtures(page); await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/v1/events?**', route => route.fulfill({ json: response(new URL(route.request().url()), records(121, n => ({ ...mobileEvent, id: `e-${n}`, title: `Window event ${n}`, start_at: '2027-01-15T09:00:00Z' })), 20) }));
  await page.goto('/events');
  await expect(page.getByTitle('Click to change location')).toContainText('Kochi');
  const pager = nav(page, 'Event pages');
  await pager.getByLabel('Page 5', { exact: true }).click();
  await expect(pager.getByLabel('Page 5', { exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(pager.getByLabel('Next page')).toBeEnabled();
  await pager.getByLabel('Next page').focus(); await page.keyboard.press('Enter');
  await expect(pager.getByLabel('Page 6', { exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(pager.getByRole('button', { name: /^Page / })).toHaveCount(5);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const box = await pager.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    const mark = pager.locator(':scope > span[aria-hidden="true"]');
    await expect.poll(async () => { const a = await mark.boundingBox(), b = await pager.locator('[aria-current="page"]').boundingBox(); return Math.abs(a.x - b.x) + Math.abs(a.y - b.y); }).toBeLessThan(2);
  }
  await pager.screenshot({ path: '/tmp/ridersync-arc-pagination-mobile.png' });
});
