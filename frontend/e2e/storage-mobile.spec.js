import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileEvent, mobileUser } from './fixtures/mobile';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true,
  geolocation: { latitude: 9.93, longitude: 76.26 }, permissions: ['geolocation'] });
const panel = page => page.getByRole('dialog', { name: 'Cookies & storage', exact: true });

test('first visit, refusal, policy and preference withdrawal work on a small phone', async ({ page }) => {
  await installMobileFixtures(page, { storageConsent: false });
  await page.setViewportSize({ width: 320, height: 568 });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/rent');
  await expect(panel(page).getByRole('button', { name: 'Reject all', exact: true })).toBeInViewport();
  await panel(page).getByRole('button', { name: 'Customize', exact: true }).click();
  const toggle = panel(page).getByRole('switch', { name: 'Remember display settings' });
  await expect(toggle).not.toBeChecked();
  await expect(panel(page).getByText('Always on', { exact: true })).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Save choices' })).toBeInViewport();
  await panel(page).getByRole('button', { name: 'Reject all', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cookie settings', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'list view', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('ridersync_rental_view'))).toBeNull();
  await page.reload();
  await expect(page.getByRole('button', { name: 'grid view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Cookie settings', exact: true }).last().click();
  await panel(page).getByRole('switch', { name: 'Remember display settings' }).click();
  await panel(page).getByRole('button', { name: 'Save choices' }).click();
  await page.getByRole('button', { name: 'list view', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_rental_view'))).toBe('list');
  await page.reload();
  await expect(page.getByRole('button', { name: 'list view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Cookie settings', exact: true }).last().click();
  await panel(page).getByRole('button', { name: 'Reject all', exact: true }).click();
  await expect(page.getByRole('button', { name: 'grid view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('ridersync_rental_view'))).toBeNull();
  expect(await page.evaluate(() => document.cookie)).toBe('');
  await page.goto('/storage');
  await expect(page.getByRole('heading', { name: 'Cookies & browser storage' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('preferences are only saved on confirmation and Escape restores focus with reduced motion', async ({ page }) => {
  await installMobileFixtures(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/storage');
  const reopen = page.locator('.storage-consent').getByRole('button', { name: 'Cookie settings', exact: true });
  await reopen.click();
  await expect(panel(page).getByRole('heading', { name: 'Cookies & storage' })).toBeFocused();
  await panel(page).getByRole('switch', { name: 'Remember display settings' }).click();
  // Safari pointer activation can blur the heading without focusing the switch.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Escape');
  await expect(reopen).toBeFocused();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ridersync_storage_consent')).value.preferences)).toBe(false);
  await reopen.click();
  await expect(panel(page).getByRole('switch', { name: 'Remember display settings' })).not.toBeChecked();
  await expect(panel(page)).toHaveCSS('opacity', '1');
  await expect(panel(page).getByRole('button', { name: 'Save choices' })).toBeInViewport();
  await page.screenshot({ path: '/tmp/ridersync-storage-preferences.png' });
});

test('a preference withdrawal in another tab removes saved display settings immediately', async ({ page, context }) => {
  await installMobileFixtures(page, { storageConsent: false });
  await page.goto('/rent');
  await panel(page).getByRole('button', { name: 'Accept all', exact: true }).click();
  await page.getByRole('button', { name: 'list view', exact: true }).click();
  const other = await context.newPage();
  await installMobileFixtures(other, { storageConsent: false });
  await other.goto('/rent');
  await expect(other.getByRole('button', { name: 'list view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await other.locator('.storage-consent').getByRole('button', { name: 'Cookie settings' }).click();
  await panel(other).getByRole('button', { name: 'Reject all', exact: true }).click();
  await expect(page.getByRole('button', { name: 'grid view', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('ridersync_rental_view'))).toBeNull();
  await other.close();
});

test('returning to events refreshes discovery and hides a newly private event', async ({ page }) => {
  await installMobileFixtures(page);
  const counts = { discover: 0, stats: 0, popular: 0 };
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/events') counts.discover++;
    if (path === '/api/v1/events/stats') counts.stats++;
    if (path === '/api/v1/events/popular-locations') counts.popular++;
  });
  await page.goto('/events');
  await expect(page.getByRole('heading', { name: 'Weekend Riders Meetup', exact: true })).toBeVisible();
  await expect.poll(() => counts.stats).toBe(1);
  await expect.poll(() => counts.popular).toBe(1);
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('navigation', { name: 'Mobile navigation', exact: true }).getByRole('link', { name: 'Rent Bike', exact: true }).click();
  await expect(page.getByRole('button', { name: 'grid view', exact: true })).toBeVisible();
  const before = { ...counts };
  // The organizer changes the event to private while the rider is away.
  await page.route('**/api/v1/events?**', route => route.fulfill({ json: { data: [], total: 0 } }));
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('navigation', { name: 'Mobile navigation', exact: true }).getByRole('link', { name: 'Events', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No events found', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: mobileEvent.title, exact: true })).toHaveCount(0);
  for (const key of ['discover', 'stats', 'popular']) {
    await expect.poll(() => counts[key]).toBeGreaterThan(before[key]);
  }
});

test('bookmark changes and deletion update cached event pages', async ({ page }) => {
  await installMobileFixtures(page);
  let saved = false, deleted = false;
  const current = () => ({ ...mobileEvent, creator_id: mobileUser.id, is_bookmarked: saved });
  await page.route('**/api/v1/events**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/events') return route.fulfill({ json: { data: deleted ? [] : [current()], total: deleted ? 0 : 1 } });
    if (path === '/api/v1/events/event-one/bookmark') {
      saved = route.request().method() === 'POST';
      return route.fulfill({ json: {} });
    }
    if (path === '/api/v1/events/event-one') {
      if (route.request().method() === 'DELETE') deleted = true;
      return route.fulfill({ json: current() });
    }
    return route.fallback();
  });
  await page.goto('/events');
  await page.getByRole('button', { name: 'Bookmark event', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove bookmark', exact: true })).toBeVisible();
  await page.getByRole('heading', { name: mobileEvent.title, exact: true }).click();
  await expect(page.getByRole('button', { name: /Saved/ })).toBeVisible();
  await page.getByRole('button', { name: /Saved/ }).click();
  await expect(page.getByRole('button', { name: /Save Event/ })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Events', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Bookmark event', exact: true })).toBeVisible();
  await page.getByRole('heading', { name: mobileEvent.title, exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Delete Event', exact: true }).click();
  await expect(page).toHaveURL(/\/events$/);
  await expect(page.getByRole('heading', { name: 'No events found', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: mobileEvent.title, exact: true })).toHaveCount(0);
});

test('cookie settings leave map GPS and layer controls clickable on phone and desktop', async ({ page }) => {
  await installMobileFixtures(page);
  await page.goto('/maps');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const cookie = page.locator('.storage-consent').getByRole('button', { name: 'Cookie settings', exact: true });
    await expect(cookie).toBeInViewport();
    await expect(page.getByRole('button', { name: 'My GPS Location', exact: true })).toBeVisible();
    // A trial click performs hit testing without starting location sharing.
    await page.getByRole('button', { name: 'My GPS Location', exact: true }).click({ trial: true });
    await page.getByRole('button', { name: 'Map Layers', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Map Layer Style', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Close map layers', exact: true }).click({ timeout: 6000 });
    await cookie.click();
    await expect(panel(page).getByRole('button', { name: 'Save choices' })).toBeInViewport();
    await panel(page).getByRole('button', { name: 'Reject all', exact: true }).click();
  }
});

test('the app and consent choices remain usable when browser storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, {
      get: () => { throw new DOMException('Storage denied', 'SecurityError'); },
    });
  });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Start riding', exact: true })).toBeVisible();
  await panel(page).getByRole('button', { name: 'Accept all', exact: true }).click();
  const reopen = page.locator('.storage-consent').getByRole('button', { name: 'Cookie settings', exact: true });
  await reopen.click();
  await expect(panel(page).getByRole('switch', { name: 'Remember display settings' })).toBeChecked();
  await panel(page).getByRole('button', { name: 'Reject all', exact: true }).click();
  await expect(reopen).toBeVisible();
  expect(errors).toEqual([]);
});

test('event pagination keeps its bounds while a new page is loading', async ({ page }) => {
  await installMobileFixtures(page);
  let release, waiting = false, located = false;
  const gate = new Promise(resolve => { release = resolve; });
  const events = Array.from({ length: 41 }, (_, i) => ({ ...mobileEvent, id: `cache-${i + 1}`, title: `Cache event ${i + 1}` }));
  await page.route('**/api/v1/events?**', async route => {
    const url = new URL(route.request().url());
    located ||= url.searchParams.has('lat');
    const index = Number(url.searchParams.get('page') || 0);
    if (index === 1) { waiting = true; await gate; }
    return route.fulfill({ json: { data: events.slice(index * 20, index * 20 + 20), total: events.length } });
  });
  await page.goto('/events');
  await expect.poll(() => located).toBe(true);
  await expect(page.getByRole('heading', { name: 'Cache event 1', exact: true })).toBeVisible();
  const pager = page.getByRole('navigation', { name: 'Event pages', exact: true });
  await pager.getByLabel('Page 2', { exact: true }).click();
  try {
    await expect.poll(() => waiting).toBe(true);
    await expect(pager).toBeVisible();
    await expect(pager.getByLabel('Page 3', { exact: true })).toBeDisabled();
    await expect(page.getByRole('heading', { name: 'Cache event 1', exact: true })).toHaveCount(0);
  } finally { release(); }
  await expect(page.getByRole('heading', { name: 'Cache event 21', exact: true })).toBeVisible();
  await expect(pager.getByLabel('Page 2', { exact: true })).toHaveAttribute('aria-current', 'page');
});
