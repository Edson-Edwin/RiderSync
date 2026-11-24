import { test, expect } from './fixtures/test';
import { chooseRange } from './fixtures/datePicker';
import { installMobileFixtures } from './fixtures/mobile';

const routes = ['/', '/rides', '/messages', '/garage', '/contacts', '/profile', '/setup-profile', '/events', '/events/create', '/events/event-one', '/my-tickets', '/rent', '/rent/bikes/listing-one', '/rent/bookings', '/rent/my-listings', '/rent/list-bike', '/agency/login', '/rental-owner/dashboard', '/rental-owner/bikes', '/rental-owner/bookings', '/rental-owner/calendar', '/rental-owner/analytics', '/rental-owner/agency', '/rental-owner/bikes/new', '/admin'];

for (const width of [320, 390, 768, 1280]) {
  test.describe(`${width}px responsive routes`, () => {
    test.use({ viewport: { width, height: 844 }, geolocation: { latitude: 9.93, longitude: 76.26 }, permissions: ['geolocation'], hasTouch: width < 1024 });
    test('populated routes fit the viewport without page errors or clipped layouts', async ({ context }, testInfo) => {
      test.setTimeout(120000);
      const errors = [];
      for (const path of routes) {
        await test.step(path, async () => {
          // Each route is a separate layout check. Isolate its document so
          // unloading one screen cannot abort requests in the next check.
          const page = await context.newPage();
          await installMobileFixtures(page);
          const onError = error => errors.push(`${path}: ${error.message}`);
          page.on('pageerror', onError);
          try {
          await page.goto(path);
          await expect(page.locator('main').first().getByRole('heading').first()).toBeVisible();
          if (path === '/rental-owner/dashboard') await expect(page.getByRole('region', { name: 'Booking finances' })).toBeVisible();
          if (path === '/rental-owner/bookings') {
            await expect(page.getByRole('link', { name: 'Open pickup and return checklist' })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Mark rental active' })).toBeVisible();
          }
          if (path === '/rental-owner/calendar') await expect(page.getByRole('button', { name: /View reservation for/ }).first()).toBeVisible();
          await expect(page.getByText('Something Went Off Route', { exact: true })).toHaveCount(0);
          const overflow = await page.evaluate(() => {
            const main = document.querySelector('main');
            const available = document.documentElement.clientWidth;
            return { content: main.scrollWidth, available, nodes: [...main.querySelectorAll('*')].filter(node => {
              const rect = node.getBoundingClientRect();
              let ancestor = node.parentElement;
              while (ancestor && ancestor !== main) {
                if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(ancestor).overflowX)) return false;
                ancestor = ancestor.parentElement;
              }
              return rect.width && rect.right > available + 1 && rect.left >= 0 && node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
            }).slice(0, 8).map(node => ({ tag: node.tagName, class: node.className, text: node.textContent.slice(0, 50), style: node.getAttribute('style') })) };
          });
          if (overflow.content > overflow.available + 1) console.log(path, width, JSON.stringify(overflow.nodes));
          expect.soft(overflow.content, `${path} content overflows at ${width}px`).toBeLessThanOrEqual(overflow.available + 1);
          expect.soft(await page.locator('header').first().evaluate(el => el.scrollWidth), `${path} navigation overflows at ${width}px`).toBeLessThanOrEqual(overflow.available + 1);
          if (path === '/rides' && width === 390) await page.screenshot({ path: '/tmp/ridersync-mobile-rides.png' });
          } catch (error) {
            await testInfo.attach(`layout-${path.replaceAll('/', '_')}`, { body: await page.screenshot(), contentType: 'image/png' });
            throw error;
          } finally {
            page.off('pageerror', onError);
            await page.unrouteAll({ behavior: 'ignoreErrors' });
            await page.close();
          }
        });
      }
      expect(errors).toEqual([]);
    });
  });
}

test.describe('phone interactions', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, geolocation: { latitude: 9.93, longitude: 76.26, accuracy: 10 }, permissions: ['geolocation'] });
  test.beforeEach(async ({ page }) => installMobileFixtures(page));

  test('navigation reaches rider, rental, account and owner routes and closes on selection', async ({ page }) => {
    await page.goto('/');
    for (const [label, path] of [['Rides', '/rides'], ['Rent Bike', '/rent'], ['My Profile', '/profile'], ['Emergency Contacts', '/contacts'], ['Agency Portal', '/rental-owner/dashboard']]) {
      await page.getByRole('button', { name: 'Open navigation' }).click();
      const menu = page.getByRole('dialog', { name: 'Navigation', exact: true });
      await expect(menu).toBeVisible();
      if (label === 'Rides') await page.screenshot({ path: '/tmp/ridersync-mobile-navigation.png' });
      await menu.getByRole('link', { name: label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(menu).toBeHidden();
      await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
    }
  });

  test('garage form can be completed and submitted above a phone keyboard', async ({ page }) => {
    await page.goto('/garage');
    await page.getByRole('button', { name: /add.*motorcycle/i }).first().click();
    await page.setViewportSize({ width: 390, height: 480 });
    await page.getByPlaceholder('Yamaha / BMW').fill('Honda');
    await page.getByPlaceholder('YZF-R1 / GS 1250').fill('CB350');
    const saved = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/motorcycles'));
    await page.getByRole('button', { name: /add to garage/i }).click();
    expect((await saved).postDataJSON()).toMatchObject({ make: 'Honda', model: 'CB350' });
    await expect(page.getByPlaceholder('Yamaha / BMW')).toBeHidden();
  });

  test('login form fits a narrow short screen and keeps decorative artwork out of the form', async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem('ridersync_token'));
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Start riding', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'RiderSync account' });
    await expect(dialog).toBeVisible();
    await expect(page.locator('.auth-artwork')).toBeHidden();
    await dialog.getByPlaceholder('Enter your username or email').fill('rider@example.com');
    await dialog.getByPlaceholder('Enter your password').fill('test-password');
    await expect(dialog.getByRole('button', { name: 'Login to RiderSync' })).toBeInViewport();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: '/tmp/ridersync-mobile-login.png' });
  });

  test('country picker remains usable above a phone keyboard', async ({ page }) => {
    await page.goto('/setup-profile');
    const trigger = page.getByRole('button', { name: 'Choose nationality' });
    await trigger.click();
    await page.setViewportSize({ width: 390, height: 480 });
    const region = page.getByRole('dialog', { name: 'Select your region' });
    await region.getByPlaceholder('Search by country or region').fill('India');
    await region.getByRole('button', { name: 'India', exact: true }).click();
    await expect(region).toBeHidden();
    await expect(trigger).toContainText('India');
    await expect(trigger).toBeFocused();
  });

  test('rental dates and confirmation remain usable on a phone', async ({ page }) => {
    await page.goto('/rent/bikes/listing-one');
    await chooseRange(page, 'Rental dates', '2027-01-15', '2027-01-16');
    await page.getByRole('button', { name: 'Book Now', exact: true }).click();
    await expect(page.getByText('Review booking request', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send booking request' })).toBeEnabled();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Rental dates:/ })).toHaveAttribute('aria-label', /Jan 15.*16.*2027/);
  });

  test('event join and emergency contact forms work on a phone', async ({ page }) => {
    await page.goto('/events/event-one');
    const rsvp = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/events/event-one/rsvp'));
    await page.getByRole('button', { name: 'Join Event (Free)', exact: true }).click();
    await rsvp;
    await page.goto('/contacts');
    await page.getByRole('button', { name: /add.*contact/i }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Emergency contact details' });
    await dialog.getByPlaceholder('e.g. Jane Doe').fill('Test Contact');
    await dialog.getByPlaceholder('e.g. Spouse / Parent / Friend').fill('Friend');
    await dialog.locator('input[type="tel"]').fill('+919876543219');
    const saved = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/emergency-contacts'));
    await dialog.getByRole('button', { name: /save safety contact/i }).click();
    expect((await saved).postDataJSON()).toMatchObject({ name: 'Test Contact', relationship: 'Friend', phone_number: '+919876543219' });
    await expect(dialog).toBeHidden();
  });

  test('phone map fits a calculated route summary and starts navigation', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.route('**/api/v1/geocoding/search**', route => {
      const start = new URL(route.request().url()).searchParams.get('q')?.includes('Kochi');
      return route.fulfill({ json: { results: [{ name: start ? 'Kochi stop' : 'Thrissur stop', latitude: start ? 9.93 : 10.52, longitude: start ? 76.26 : 76.21 }] } });
    });
    await page.route('**/api/v1/routing/calculate-route', route => route.fulfill({ json: {
      geometry: { type: 'LineString', coordinates: [[76.26, 9.93], [76.21, 10.52]] }, distance_meters: 75000, duration_seconds: 5400, eta_formatted: '1 hrs 30 mins', instructions: [{ text: 'Head north' }],
    } }));
    await page.goto('/maps');
    await page.getByPlaceholder('Choose starting point...').fill('Kochi');
    await page.getByRole('button', { name: 'Kochi stop Landmark', exact: true }).click();
    await page.getByPlaceholder('Choose destination...').fill('Thrissur');
    const destination = page.getByRole('button', { name: 'Thrissur stop Landmark', exact: true });
    await destination.click();
    await expect(page.getByText('75.0 km · Estimated time 1 hrs 30 mins', { exact: true })).toBeVisible();
    for (const selector of ['.route-panel', '.route-panel-content']) {
      await expect.poll(() => page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.getByRole('button', { name: /start ride navigation/i }).click();
    await expect(page.getByRole('button', { name: 'Exit Ride' })).toBeVisible();
  });
});
