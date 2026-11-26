import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

test('a saved pack reopens offline and a rider sees a changed stop after reconnecting', async ({ page, browser }, testInfo) => {
  await installMobileFixtures(page);
  await page.routeWebSocket('**/ws/tracking?**', () => {});
  let member = true;
  let destination = 'Hill gate';
  const ride = () => ({ ...mobileRide, briefing: { required_gear: 'Rain jacket' }, waypoints: [
    { sequence_order: 0, location_name: 'Bus stand', latitude: 10.1, longitude: 76.1 },
    { sequence_order: 1, location_name: destination, latitude: 10.2, longitude: 76.2 },
  ] });
  await page.route('**/api/v1/rides/ride-one', r => r.fulfill({ json: ride() }));
  await page.route('**/api/v1/rides/ride-one/membership', r => r.fulfill({ json: { user_id: mobileUser.id, member, status: member ? 'ACCEPTED' : 'REMOVED' } }));
  await page.goto('/rides/ride-one');
  await page.getByRole('button', { name: 'Expand sheet' }).click();
  const panel = page.getByRole('region', { name: 'Offline ride pack' });
  await panel.getByRole('button', { name: 'Prepare offline pack' }).click();
  await panel.getByRole('checkbox', { name: /Emergency Contact/ }).check();
  const downloadEvent = page.waitForEvent('download');
  await panel.getByRole('link', { name: 'Download offline ride pack' }).click();
  const download = await downloadEvent;
  const saved = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(saved);
  await expect(panel.getByText(/matches the latest check/)).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Expand sheet' }).click();
  await expect(panel.getByText(/matches the latest check/)).toBeVisible();
  await page.context().setOffline(true);
  await expect(panel.getByText(/Offline. Open your previously downloaded file/)).toBeVisible();
  const offline = await browser.newContext({ offline: true });
  try {
    const file = await offline.newPage();
    const requests = [];
    file.on('request', r => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
    if (browser.browserType().name() === 'webkit') {
      // WebKit's offline emulation rejects file:// navigation in a new context.
      await file.setContent(await readFile(saved, 'utf8'));
    } else {
      await file.goto(pathToFileURL(saved).href);
    }
    await expect(file.getByText('Hill gate', { exact: true })).toBeVisible();
    await expect(file.getByText('Rain jacket', { exact: true })).toBeVisible();
    await expect(file.getByRole('link', { name: '+919876543211' })).toHaveAttribute('href', 'tel:+919876543211');
    expect(requests).toEqual([]);
  } finally { await offline.close(); }
  destination = 'New hill gate';
  await page.context().setOffline(false);
  await expect(panel.getByText(/differ from your last download/)).toBeVisible();
  await panel.getByRole('button', { name: 'Forget download record' }).click();
  await expect(panel.getByText(/Last download requested/)).toHaveCount(0);
  await page.clock.install();
  await panel.getByRole('button', { name: 'Prepare offline pack' }).click();
  const link = panel.getByRole('link', { name: 'Download offline ride pack' });
  await expect(link).toBeVisible();
  member = false;
  await page.clock.fastForward(30_001);
  await expect(link).toHaveCount(0);
  await expect(panel.getByRole('alert')).toContainText('An accepted place');
});
