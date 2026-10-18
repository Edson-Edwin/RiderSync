import { test, expect } from '@playwright/test';

test('account dialog keeps keyboard focus inside, closes with Escape and restores focus', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const trigger = page.getByRole('button', { name: 'Start riding', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'RiderSync account' });
  await expect(dialog).toBeFocused();
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('link', { name: 'support@ridersync.app', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close account dialog', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden');
  // A press has visible feedback without changing surrounding layout.
  const before = await trigger.evaluate(el => el.offsetWidth);
  await trigger.hover();
  await page.mouse.down();
  await expect.poll(() => trigger.evaluate(el => parseFloat(getComputedStyle(el).scale))).toBeLessThan(1);
  await page.mouse.up();
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect.poll(() => trigger.evaluate(el => ['none', '1'].includes(getComputedStyle(el).scale))).toBe(true);
  const after = await trigger.evaluate(el => el.offsetWidth);
  expect(Math.abs(after - before)).toBeLessThan(1);
});

for (const reduced of [false, true]) {
  test(`mobile map panels work with ${reduced ? 'reduced' : 'standard'} motion`, async ({ page }) => {
    await page.setViewportSize({ width: reduced ? 320 : 390, height: 844 });
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await page.addInitScript(() => localStorage.setItem('ridersync_token', 'fixture-token'));
    await page.route('**/api/v1/**', route => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({ json: path === '/api/v1/users/me' ? { id: 'rider', fullName: 'Test Rider', email: 'test@example.com' } : {} });
    });
    await page.route('https://basemaps.cartocdn.com/**', route => route.fulfill({ json: {
      version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef5f3' } }],
    } }));
    await page.goto('/maps');
    const panel = page.locator('.route-panel');
    await expect(panel).toBeVisible();
    await page.getByRole('button', { name: 'Collapse route planner' }).last().click();
    await expect(page.getByPlaceholder('Choose starting point...')).toBeHidden();
    await page.getByRole('button', { name: 'Expand route planner' }).last().click();
    await expect(page.getByPlaceholder('Choose starting point...')).toBeVisible();
    const layers = page.getByRole('button', { name: 'Map Layers', exact: true });
    await layers.click();
    const dialog = page.getByRole('dialog', { name: 'Map Layer Style' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(layers).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (reduced) {
      const duration = await panel.evaluate(el => getComputedStyle(el.querySelector('button')).transitionDuration);
      expect(duration.split(',').every(value => parseFloat(value) <= 0.001)).toBe(true);
    }
    // The preference can change without a reload or losing entered stops.
    await page.getByPlaceholder('Choose starting point...').fill('My starting point');
    await page.emulateMedia({ reducedMotion: reduced ? 'no-preference' : 'reduce' });
    await expect(page.getByPlaceholder('Choose starting point...')).toHaveValue('My starting point');
    await page.screenshot({ path: `/tmp/ridersync-motion-mobile-${reduced ? 'reduced' : 'standard'}.png` });
  });
}
