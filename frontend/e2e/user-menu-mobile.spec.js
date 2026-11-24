import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser } from './fixtures/mobile';

const account = page => page.getByRole('button', { name: /^Account menu,/ });

test('desktop profile menu supports keyboard navigation, outside dismissal and the security destination', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await installMobileFixtures(page);
  await page.goto('/rides');
  await account(page).focus(); await page.keyboard.press('ArrowDown');
  const menu = page.getByRole('menu', { name: /^Account menu,/ });
  await expect(menu.getByRole('menuitem', { name: 'Profile', exact: true })).toBeFocused();
  await expect(menu.getByText(mobileUser.email, { exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Profile', 'Notifications', 'Account security', 'Shared locations',
    'SOS · Request help', 'My Garage', 'My Tickets', 'Sign out',
  ]);
  await page.keyboard.press('End'); await expect(menu.getByRole('menuitem', { name: 'Sign out', exact: true })).toBeFocused();
  await page.keyboard.press('Home'); await expect(menu.getByRole('menuitem', { name: 'Profile', exact: true })).toBeFocused();
  await page.keyboard.press('m'); await expect(menu.getByRole('menuitem', { name: 'My Garage', exact: true })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await expect(account(page)).toBeFocused();
  await account(page).click(); await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Sign out', exact: true })).toHaveCSS('opacity', '1');
  const box = await menu.boundingBox(); expect(box.x).toBeGreaterThanOrEqual(12); expect(box.x + box.width).toBeLessThanOrEqual(1268);
  await page.screenshot({ path: test.info().outputPath('account-menu-desktop.png') });
  await page.getByRole('heading', { name: 'Ride Management', exact: true }).click();
  await expect(account(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toHaveCount(0);
  await account(page).focus(); await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Profile', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Notifications', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Account security', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/profile#account-security$/);
  const heading = page.getByRole('heading', { name: 'Security & Credentials', exact: true });
  await expect(heading).toBeInViewport(); await expect(heading).toBeFocused();
});

test('phone account sheet keeps long identities contained, restores focus and resizes without losing keyboard access', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installMobileFixtures(page);
  await page.route('**/api/v1/users/me', route => route.fulfill({ json: { ...mobileUser,
    full_name: 'A rider with an unusually long account display name that must stay inside the menu',
    email: 'a-very-long-rider-address-that-needs-to-fit@example.com', avatar_url: '/broken-avatar.png' } }));
  await page.route('**/broken-avatar.png', route => route.fulfill({ status: 404 }));
  await page.goto('/rides');
  await expect(account(page).locator('img')).toHaveAttribute('src', /\.webp$/);
  await account(page).click();
  const sheet = page.getByRole('dialog', { name: /^Account menu,/ });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS('opacity', '1');
  await expect(page.locator('#root')).toHaveJSProperty('inert', true);
  expect(await sheet.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await expect(sheet.getByRole('menuitem', { name: 'My Tickets' })).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('account-menu-phone.png') });
  await sheet.getByRole('button', { name: 'Close account menu' }).click();
  await expect(sheet).toHaveCount(0); await expect(page.locator('#root')).toHaveJSProperty('inert', false);
  await expect(account(page)).toBeFocused();
  await account(page).click(); await expect(sheet).toBeVisible();
  await page.setViewportSize({ width: 800, height: 600 });
  const menu = page.getByRole('menu', { name: /^Account menu,/ });
  await expect(menu).toBeVisible(); await expect(menu).toBeFocused();
  await expect(page.locator('#root')).toHaveJSProperty('inert', false);
  await page.keyboard.press('Escape'); await expect(account(page)).toBeFocused();
});

test('a short phone sheet scrolls its actions and drag dismisses only from the handle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 320 });
  await installMobileFixtures(page); await page.goto('/rides');
  await account(page).click();
  const sheet = page.getByRole('dialog', { name: /^Account menu,/ });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveCSS('touch-action', 'pan-y');
  await expect(sheet).toBeFocused();
  await page.keyboard.press('End');
  await expect(sheet.getByRole('menuitem', { name: 'Sign out', exact: true })).toBeFocused();
  await expect(sheet.getByRole('menuitem', { name: 'Sign out', exact: true })).toBeInViewport();
  await page.keyboard.press('Home');
  const handle = sheet.locator('[data-user-menu-handle]');
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 125, { steps: 10 }); await page.mouse.up();
  await expect(sheet).toHaveCount(0); await expect(account(page)).toBeFocused();
  await expect(page.locator('#root')).toHaveJSProperty('inert', false);
});

test('account destinations work and sign out clears local access immediately despite a slow server', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await installMobileFixtures(page); await page.goto('/rides');
  for (const [label, url] of [['Profile', '/profile'], ['My Garage', '/garage'], ['My Tickets', '/my-tickets']]) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await account(page).click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${url}$`));
    await expect(page.getByRole('dialog', { name: /^Account menu,/ })).toHaveCount(0);
  }
  let release;
  await page.route('**/api/v1/auth/logout', async route => { await new Promise(resolve => { release = resolve; }); await route.fulfill({ json: {} }).catch(() => {}); });
  await page.evaluate(() => window.scrollTo(0, 0));
  await account(page).click(); await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_token'))).toBe(null);
  await expect(page.getByRole('button', { name: 'Start riding', exact: true })).toBeVisible();
  await expect(page.locator('#root')).toHaveJSProperty('inert', false);
  expect(await page.evaluate(() => document.documentElement.style.overflow)).not.toBe('hidden');
  release?.();
});
