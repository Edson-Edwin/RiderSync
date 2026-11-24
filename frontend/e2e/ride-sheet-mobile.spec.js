import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

test.beforeEach(({ page }) => {
  page.on('pageerror', error => console.log(`Browser exception: ${error.stack}`));
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) console.log(`Browser error: ${message.text()}`); });
});

const participants = [
  { user_id: mobileUser.id, full_name: mobileUser.full_name, status: 'ACCEPTED' },
  { user_id: 'friend', full_name: 'Anita Rider', status: 'ACCEPTED' },
];
const ride = { ...mobileRide, privacy: 'PRIVATE', join_code: 'RIDE123', vehicle_profile: 'motorcycle', participants,
  waypoints: [{ id: 'finish', sequence_order: 2, location_name: 'Munnar', latitude: 10.08, longitude: 77.06 },
    { id: 'start', sequence_order: 0, location_name: 'Kochi', latitude: 9.93, longitude: 76.26 },
    { id: 'stop', sequence_order: 1, location_name: 'Meeting cafe', latitude: 10.0, longitude: 76.8 }] };
const sheetFor = page => page.getByRole('dialog', { name: ride.title, exact: true });
async function setup(page) {
  await installMobileFixtures(page);
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: ride }));
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: participants }));
}

for (const width of [320, 390, 1280]) {
  test(`ride sheet at ${width}px shows riders directly with coloured avatars and returns focus`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 540 : 844 });
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' });
    await setup(page); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('/rides');
    const trigger = page.locator('.ride-row').filter({ has: page.getByRole('heading', { name: mobileRide.title }) });
    await trigger.focus(); await page.keyboard.press('Enter');
    const sheet = sheetFor(page); await expect(sheet).toBeVisible(); await expect(sheet).toBeFocused();
    await expect(sheet).toHaveAttribute('aria-modal', 'true');
    await expect(sheet).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(sheet).toHaveCSS('color', 'rgb(0, 0, 0)');
    await expect(sheet.getByRole('button', { name: 'Expand sheet' })).toHaveAttribute('aria-expanded', 'false');
    await expect(sheet.getByRole('button', { name: 'Expand sheet' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.keyboard.press('PageDown');
    const grabber = sheet.getByRole('button', { name: 'Collapse sheet' }); await expect(grabber).toHaveAttribute('aria-expanded', 'true');
    const bounds = await sheet.boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(-1); expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const actions = sheet.locator('.ride-details-actions');
    await expect(actions.getByRole('button', { name: 'View Map' })).toBeVisible();
    await expect(actions.getByRole('link', { name: 'Ride group chat' })).toHaveAttribute('href', '/rides/ride-one/chat');
    await expect(actions.getByRole('button', { name: 'Invite', exact: true })).toBeVisible();
    await expect(actions.getByRole('button', { name: 'Join Ride', exact: true })).toHaveCount(0);
    for (const action of await actions.locator('button, a').all()) {
      await expect(action).toHaveCSS('background-color', 'rgb(0, 0, 0)'); await expect(action).toHaveCSS('color', 'rgb(255, 255, 255)');
      expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(43.9);
    }
    await expect(sheet.locator('.ride-details-route strong')).toHaveText(['Kochi', 'Meeting cafe', 'Munnar']);
    await expect(sheet.locator('.ride-details-riders')).toHaveJSProperty('tagName', 'UL');
    await expect(sheet.locator('details, summary')).toHaveCount(0);
    await expect(sheet.getByText('Anita Rider', { exact: true })).toBeVisible();
    await expect(sheet.getByText('Ride Leader', { exact: true })).toBeVisible();
    const avatar = sheet.locator('.ride-details-avatar img').first();
    await expect(avatar).toHaveCSS('filter', 'none');
    await avatar.scrollIntoViewIfNeeded();
    await expect.poll(() => avatar.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
    await page.screenshot({ path: test.info().outputPath(`ride-participants-${width}.png`) });
    await sheet.getByRole('button', { name: 'Code: RIDE123' }).click();
    await expect(sheet.getByRole('status').filter({ hasText: /copied|Copy this join code/ })).toBeVisible();
    await sheet.locator('[data-sheet-body]').evaluate(el => { el.scrollTop = 0; });
    await page.screenshot({ path: test.info().outputPath(`ride-sheet-${width}.png`) });
    await grabber.focus(); await page.keyboard.press('End'); await expect(sheet.getByRole('button', { name: 'Expand sheet' })).toBeVisible();
    await page.keyboard.press('Home'); await expect(grabber).toBeVisible();
    await page.keyboard.press('Escape'); await expect(sheet).toHaveCount(0); await expect(page).toHaveURL(/\/rides$/);
    await expect(trigger).toBeFocused(); expect(errors).toEqual([]);
  });
}

test('dragging the handle changes detents and dismisses without activating ride actions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await setup(page); await page.goto('/rides/ride-one');
  const sheet = sheetFor(page); const grabber = sheet.getByRole('button', { name: 'Expand sheet' });
  await expect(sheet).toBeVisible(); await expect(sheet).toHaveCSS('opacity', '1');
  let box = await grabber.boundingBox();
  await expect(grabber).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grabber.locator('span')).toHaveCSS('background-color', 'rgb(163, 163, 163)');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 340, { steps: 20 });
  await expect(grabber).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(grabber.locator('span')).toHaveCSS('background-color', 'rgb(163, 163, 163)'); await page.mouse.up();
  await expect(sheet.getByRole('button', { name: 'Collapse sheet' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Collapse sheet' }).focus(); await page.keyboard.press('End');
  await expect(grabber).toBeVisible(); box = await grabber.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, 835, { steps: 20 }); await page.mouse.up();
  await expect(sheet).toHaveCount(0); await expect(page).toHaveURL(/\/rides$/);
});

test('touch content expands before scrolling, and cancellation keeps the ride open', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'Native touch input fixture uses Chromium CDP.');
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

test('sheet keeps sharing controls and map navigation working', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ latitude: 9.93, longitude: 76.26 });
  await setup(page);
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: { ...ride, status: 'ACTIVE' } }));
  await page.route('**/api/v1/rides/ride-one/group-sharing', route => route.fulfill({
    json: { grant_id: route.request().postDataJSON().request_id, expires_at: new Date(Date.now() + 3600000).toISOString() },
  }));
  await page.route('**/api/v1/rides/ride-one/group-sharing/*', route => route.fulfill({ status: 204 }));
  await page.goto('/rides/ride-one');
  const sheet = sheetFor(page); await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  const start = sheet.getByRole('button', { name: 'Share with ride members' });
  await expect(start).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Stop Sharing' })).toHaveCount(0);
  const consent = page.getByRole('dialog', { name: 'Share precise location with this ride?' });
  await start.click();
  await consent.getByRole('button', { name: 'Share for up to 1 hour' }).click();
  await expect(sheet.getByRole('button', { name: 'Stop Sharing' })).toHaveCSS('background-color', 'rgb(220, 38, 38)');
  await sheet.getByRole('button', { name: 'Stop Sharing' }).click();
  await expect(start).toBeVisible();
  await start.click();
  await consent.getByRole('button', { name: 'Share for up to 1 hour' }).click();
  await expect(sheet.getByRole('button', { name: 'Stop Sharing' })).toBeVisible();
  await sheet.getByRole('button', { name: 'View Map' }).click(); await expect(page).toHaveURL(/\/maps\/ride-one$/);
  await expect(page.getByLabel('Ride starting point')).toHaveValue('Kochi');
});

test('a member sees exit failures inside the sheet and can retry successfully', async ({ page }) => {
  await setup(page);
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: { ...ride, creator_id: 'friend' } }));
  let exits = 0;
  await page.route('**/api/v1/rides/ride-one/leave', route => { exits++; return exits === 1 ? route.fulfill({ status: 503, json: { message: 'Please try exiting again' } }) : route.fulfill({ json: {} }); });
  await page.goto('/rides/ride-one'); const sheet = sheetFor(page); await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  await expect(sheet.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Join Ride', exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Exit Ride', exact: true }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Please try exiting again');
  await sheet.getByRole('button', { name: 'Exit Ride', exact: true }).click(); await expect(sheet).toHaveCount(0); expect(exits).toBe(2);
});

test('a new rider joins once and receives chat and exit controls after membership refresh', async ({ page }) => {
  await setup(page); let joined = false, calls = 0, complete;
  const current = () => ({ ...ride, privacy: 'PUBLIC', creator_id: 'friend', participants: joined ? participants : [participants[1]] });
  await page.route('**/api/v1/rides?**', route => route.fulfill({ json: new URL(route.request().url()).searchParams.get('mineOnly') === 'true' && !joined ? [] : [current()] }));
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: current() }));
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: current().participants }));
  await page.route('**/api/v1/rides/ride-one/join', async route => {
    calls++; await new Promise(resolve => { complete = resolve; }); joined = true; return route.fulfill({ json: participants[0] });
  });
  await page.goto('/rides/ride-one'); const sheet = sheetFor(page); await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  await expect(sheet.getByRole('link', { name: 'Ride group chat' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Join Ride', exact: true }).click();
  const briefing = page.getByRole('dialog', { name: 'Review the briefing before joining' });
  await expect(briefing.getByRole('region', { name: 'Current ride briefing' })).toBeVisible();
  expect(calls).toBe(0);
  const confirm = briefing.getByRole('button', { name: 'Confirm join or request' });
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await expect.poll(() => calls).toBe(1);
  complete(); await expect(sheet.getByRole('link', { name: 'Ride group chat' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Exit Ride', exact: true })).toBeVisible(); expect(calls).toBe(1);
  await expect(sheet.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);
});

test('a temporary ride stylesheet failure recovers without reloading or losing access to details', async ({ page }) => {
  await setup(page); let failed = false, retries = 0, documents = 0;
  page.on('request', request => { if (request.isNavigationRequest()) documents++; });
  await page.route('**/assets/DateField-*.css*', route => {
    if (!failed) { failed = true; return route.abort('failed'); }
    if (new URL(route.request().url()).searchParams.has('css-retry')) retries++;
    return route.fallback();
  });
  await page.goto('/rides/ride-one');
  await expect(sheetFor(page)).toBeVisible();
  expect(failed).toBe(true); expect(retries).toBe(1); expect(documents).toBe(1);
  expect(await page.locator('link[href*="css-retry"]').evaluateAll(links => links.some(link => Boolean(link.sheet)))).toBe(true);
  await expect(page.getByText('Something Went Off Route', { exact: true })).toHaveCount(0);
  await expect(sheetFor(page).getByRole('button', { name: 'View Map' })).toHaveCSS('background-color', 'rgb(0, 0, 0)');
});

test('a temporarily failed ride module loads through a fresh URL without reloading', async ({ page }) => {
  await setup(page); let failed = false, retries = 0, documents = 0;
  page.on('request', request => { if (request.isNavigationRequest()) documents++; });
  await page.route('**/assets/RidesView-*.js*', route => {
    if (!failed) { failed = true; return route.abort('failed'); }
    if (new URL(route.request().url()).searchParams.has('asset-retry')) retries++;
    return route.fallback();
  });
  await page.goto('/rides/ride-one'); await expect(sheetFor(page)).toBeVisible({ timeout: 15000 });
  expect(failed).toBe(true); expect(retries).toBe(1); expect(documents).toBe(1);
  await expect(page.getByText('Something Went Off Route', { exact: true })).toHaveCount(0);
});
