import { test, expect } from '@playwright/test';
import { installMobileFixtures, mobileRide } from './fixtures/mobile';

async function installRides(page) {
  await installMobileFixtures(page);
  const requests = [];
  page.on('request', request => { if (request.url().includes('/participants')) requests.push(request.url()); });
  await page.route('**/rider-portrait.png', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.route('**/missing-portrait.png', route => route.fulfill({ status: 404 }));
  const rides = [
    { ...mobileRide, creator_id: 'other-leader', participant_count: 4, participants: [
      { user_id: 'one', full_name: 'Asha Nair', avatar_url: '/rider-portrait.png', status: 'ACCEPTED' },
      { user_id: 'two', full_name: 'Dev Kumar', avatar_url: '/missing-portrait.png', status: 'ACCEPTED' },
      { user_id: 'invited', full_name: 'Pending Invitation', status: 'INVITED' },
      { user_id: 'two', full_name: 'Duplicate Dev', status: 'ACCEPTED' },
    ] },
    { ...mobileRide, id: 'large-ride', creator_id: 'other-leader', title: 'Coastal group', participant_count: 12 },
    { ...mobileRide, id: 'empty-ride', creator_id: 'other-leader', title: 'New group', participant_count: 0 },
  ];
  await page.route('**/api/v1/rides?*', route => route.fulfill({
    json: new URL(route.request().url()).searchParams.get('mineOnly') === 'true' ? [] : rides,
  }));
  return requests;
}

test('ride avatars show real data, image fallbacks, counts and spring hover without extra requests', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const requests = await installRides(page);
  await page.goto('/rides');
  const group = page.getByRole('img', { name: '4 riders: Asha Nair, Dev Kumar', exact: true });
  await expect(group).toBeVisible();
  await expect(group.locator('.ride-avatar')).toHaveCount(4);
  await expect(group.locator('img')).toHaveCount(4);
  const fallback = group.locator('img').nth(1);
  await expect(fallback).toHaveAttribute('src', /\.webp$/);
  await expect.poll(() => fallback.evaluate(image => image.naturalWidth)).toBe(128);
  const avatarSource = await fallback.getAttribute('src');
  await expect(page.getByRole('img', { name: '12 riders', exact: true })).toContainText('+8');
  await expect(page.getByRole('img', { name: '0 riders', exact: true })).toContainText('No riders yet');
  const avatar = group.locator('.ride-avatar').nth(1);
  await avatar.hover();
  await expect.poll(() => avatar.evaluate(el => el.style.getPropertyValue('--shift'))).toBe('-4.000px');
  expect(await group.locator('.ride-avatar').first().evaluate(el => el.style.getPropertyValue('--shift'))).toBe('-1.800px');
  await page.mouse.move(0, 0);
  await expect.poll(() => avatar.evaluate(el => el.style.getPropertyValue('--shift'))).toBe('0px');
  expect(requests).toHaveLength(0);
  await page.screenshot({ path: test.info().outputPath('ride-avatars-desktop.png') });
  await page.reload();
  await expect(page.getByRole('img', { name: '4 riders: Asha Nair, Dev Kumar', exact: true }).locator('img').nth(1)).toHaveAttribute('src', avatarSource);
});

test('avatar groups fit a narrow phone, respect reduced motion and keep ride actions usable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installRides(page);
  await page.goto('/rides');
  const group = page.getByRole('img', { name: '12 riders', exact: true });
  await group.focus();
  await expect(group).toBeFocused();
  await expect(group.locator('.ride-avatar').first()).toHaveCSS('transform', 'none');
  const row = group.locator('..');
  const bounds = await row.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  const avatars = await group.boundingBox();
  const join = row.getByRole('button', { name: 'JOIN', exact: true });
  const button = await join.boundingBox();
  expect(avatars.x + avatars.width).toBeLessThanOrEqual(button.x);
  await page.screenshot({ path: test.info().outputPath('ride-avatars-mobile.png') });
  await page.getByRole('img', { name: '4 riders: Asha Nair, Dev Kumar', exact: true }).focus();
  await page.keyboard.press('Enter');
  const details = page.getByRole('dialog', { name: mobileRide.title, exact: true });
  await expect(details).toBeVisible();
  await expect(details.getByRole('heading', { name: mobileRide.title, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await page.getByRole('img', { name: '4 riders: Asha Nair, Dev Kumar', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(details).toBeVisible();
  await page.goto('/profile');
  const profileAvatar = page.getByRole('img', { name: 'Your avatar', exact: true });
  await expect(profileAvatar).toBeVisible();
  const source = await profileAvatar.getAttribute('src');
  expect(source).toMatch(/\.webp$/);
  await expect(page.getByRole('button', { name: /^Account menu,/ }).locator('img')).toHaveAttribute('src', source);
  await page.getByLabel('Full Name', { exact: true }).fill('Another Display Name');
  await expect(profileAvatar).toHaveAttribute('src', source);
});
