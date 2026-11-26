import { test, expect } from './fixtures/test';
import { sheetFor, setup } from './fixtures/rideSheet';

// Chromium native touch dispatch uses CDP. Keep this test in the desktop
// Chromium project; WebKit mobile retains the shared sheet interaction tests.
test('touch content expands before scrolling, and cancellation keeps the ride open', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ reducedMotion: 'reduce' });
  await setup(page); await page.goto('/rides/ride-one'); const sheet = sheetFor(page); await expect(sheet).toBeVisible();
  const cdp = await context.newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x: 180, y }] });
  await touch('touchStart', 690); await touch('touchMove', 675); await touch('touchMove', 480); await touch('touchMove', 280); await touch('touchEnd');
  await expect(sheet.getByRole('button', { name: 'Collapse sheet' })).toBeVisible();
  const body = sheet.locator('[data-sheet-body]'); await body.evaluate(el => { el.scrollTop = 200; });
  await touch('touchStart', 550); await touch('touchMove', 530); await touch('touchMove', 300); await touch('touchEnd');
  await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(200);
  await body.evaluate(el => { el.scrollTop = 0; });
  await touch('touchStart', 350); await touch('touchMove', 370); await touch('touchMove', 550); await touch('touchCancel');
  await expect(sheet).toBeVisible(); await expect(sheet.getByRole('button', { name: 'Collapse sheet' })).toBeVisible();
  await cdp.detach();
});
