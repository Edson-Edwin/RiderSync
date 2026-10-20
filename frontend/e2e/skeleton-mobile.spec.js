import { test, expect } from '@playwright/test';
import { installMobileFixtures, mobileRide } from './fixtures/mobile';

for (const width of [320, 1280]) {
  test(`ride skeletons reveal fetched rows and reset on pagination at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    if (width === 320) await page.emulateMedia({ reducedMotion: 'reduce' });
    await installMobileFixtures(page);
    let releaseFirst, releaseSecond;
    const first = new Promise(resolve => { releaseFirst = resolve; });
    const second = new Promise(resolve => { releaseSecond = resolve; });
    await page.route('**/api/v1/rides?*', async route => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('mineOnly') === 'true') return route.fulfill({ json: [] });
      const pageNumber = Number(url.searchParams.get('page') || 0);
      await (pageNumber === 0 ? first : second);
      const data = Array.from({ length: 24 }, (_, index) => ({ ...mobileRide, id: `ride-${pageNumber * 24 + index + 1}`,
        title: `Mountain ride ${pageNumber * 24 + index + 1}` }));
      await route.fulfill({ json: { data, total: 48, total_pages: 2 } });
    });
    await page.goto('/rides');
    const results = page.locator('#ride-results');
    await expect(results).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText('Loading rides…', { exact: true })).toHaveCount(1);
    await expect(results.locator('.t-skel[data-state="loading"]')).toHaveCount(3);
    await expect(results.getByRole('button')).toHaveCount(0);
    expect(await results.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    if (width === 320) await expect(results.locator('.t-skel-piece').first()).toHaveCSS('animation-name', 'none');
    await results.locator('.ride-row-skeleton').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`ride-skeletons-${width}px.png`) });
    releaseFirst();
    await expect(page.getByRole('heading', { name: 'Mountain ride 1', exact: true })).toBeVisible();
    await expect(results).toHaveAttribute('aria-busy', 'false');
    await expect(results.locator('.t-skel.is-revealed')).toHaveCount(24);
    await expect(results.locator('.t-skel-content').first()).toHaveCSS('opacity', '1');
    await expect(results.locator('.t-skel-content').first()).not.toHaveAttribute('inert');
    const pager = page.getByRole('navigation', { name: 'Ride pages', exact: true });
    await pager.getByLabel('Next page').click();
    await expect(results).toHaveAttribute('aria-busy', 'true');
    await expect(results.locator('.t-skel[data-state="loading"]')).toHaveCount(3);
    await expect(page.getByRole('heading', { name: 'Mountain ride 1', exact: true })).toHaveCount(0);
    await expect(pager.getByLabel('Next page')).toBeDisabled();
    releaseSecond();
    await expect(page.getByRole('heading', { name: 'Mountain ride 25', exact: true })).toBeVisible();
    await expect(pager.getByLabel('Page 2', { exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(results.locator('.t-skel[data-state="loading"]')).toHaveCount(0);
    expect(await results.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  });
}

test('failed and empty ride responses stop skeletons and expose a usable retry', async ({ page }) => {
  await installMobileFixtures(page);
  let failing = true;
  await page.route('**/api/v1/rides?*', route => {
    if (new URL(route.request().url()).searchParams.get('mineOnly') === 'true') return route.fulfill({ json: [] });
    return failing ? route.fulfill({ status: 500, json: { message: 'Rides temporarily unavailable' } })
      : route.fulfill({ json: { data: [], total: 0, total_pages: 0 } });
  });
  await page.goto('/rides');
  const retry = page.getByRole('button', { name: 'Retry rides', exact: true });
  await expect(retry).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.t-skel[data-state="loading"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'No rides found', exact: true })).toHaveCount(0);
  failing = false;
  await retry.click();
  await expect(page.getByRole('heading', { name: 'No rides found', exact: true })).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.locator('.t-skel')).toHaveCount(0);
});
