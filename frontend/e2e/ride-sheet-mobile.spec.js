import { test, expect } from './fixtures/test';
import { mobileRide } from './fixtures/mobile';
import { participants, ride, sheetFor, setup } from './fixtures/rideSheet';

test.beforeEach(({ page }) => {
  page.on('pageerror', error => console.log(`Browser exception: ${error.stack}`));
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) console.log(`Browser error: ${message.text()}`); });
});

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

test('sheet keeps sharing controls and map navigation working', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']); await context.setGeolocation({ latitude: 9.93, longitude: 76.26 });
  await setup(page); await page.goto('/rides/ride-one'); const sheet = sheetFor(page); await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  await sheet.getByRole('button', { name: 'Start Sharing' }).click();
  await page.mouse.move(1, 1);
  await expect(sheet.getByRole('button', { name: 'Stop Sharing' })).toHaveCSS('background-color', 'rgb(220, 38, 38)');
  await sheet.getByRole('button', { name: 'Stop Sharing' }).click();
  await page.mouse.move(1, 1);
  await expect(sheet.getByRole('button', { name: 'Start Sharing' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Start Sharing' })).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await sheet.getByRole('button', { name: 'Start Sharing' }).click(); await expect(sheet.getByRole('button', { name: 'Stop Sharing' })).toBeVisible();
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
    calls++; await new Promise(resolve => { complete = resolve; }); joined = true; return route.fulfill({ json: {} });
  });
  await page.goto('/rides/ride-one'); const sheet = sheetFor(page); await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  await expect(sheet.getByRole('link', { name: 'Ride group chat' })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Join Ride', exact: true }).click();
  await expect(sheet.getByRole('button', { name: 'Joining…' })).toBeDisabled(); expect(calls).toBe(1);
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

test('combined sheet refreshes two reads and closes immediately after access is revoked', async ({ page }) => {
  test.skip(process.env.VITE_RIDE_MEMBER_VIEW !== 'true', 'Requires the member view build');
  await setup(page);
  const reads = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path.startsWith('/api/v1/rides/ride-one')) reads.push(path.split('/').at(-1));
  });
  let revoked = false;
  await page.route('**/api/v1/rides/ride-one/member-view', route => route.fulfill(revoked ?
    { status: 403, json: { message: 'Membership required' } } : { json: {
      ride, membership: { user_id: ride.creator_id, ride_id: ride.id, member: true, status: 'ACCEPTED' },
      leadership: { owner_id: ride.creator_id, roles: { [ride.creator_id]: 'OWNER', friend: 'RIDER' }, revision: 1 },
      roll_call: { enabled: false, revision: 1 },
    } }));
  await page.goto('/rides/ride-one');
  const sheet = sheetFor(page);
  await expect(sheet.getByRole('button', { name: 'Invite', exact: true })).toBeVisible();
  await expect(sheet.getByRole('region', { name: 'Ride participants' }).getByText('Anita Rider', { exact: true })).toBeVisible();
  await expect.poll(() => reads.length, { timeout: 9000 }).toBe(4);
  expect(reads.sort()).toEqual(['member-view', 'member-view', 'participants', 'participants']);
  revoked = true;
  await expect(sheet).toHaveCount(0, { timeout: 9000 });
  await expect(page).toHaveURL(/\/rides$/);
  await expect(page.getByText('You no longer have access to this ride.')).toBeVisible();
});
