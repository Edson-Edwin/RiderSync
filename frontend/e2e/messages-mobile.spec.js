import { test, expect } from '@playwright/test';
import { installMobileFixtures, mobileRide } from './fixtures/mobile';

const room = (id, title, content, unread, timestamp) => ({ ride_id: id, title, unread_count: unread, created_at: '2026-10-01T09:00:00Z',
  last_message: content ? { id: `msg-${id}`, ride_id: id, sender_id: 'anita', sender_name: 'Anita', content, timestamp, sequence: '1' } : null });

async function installMessages(page) {
  await installMobileFixtures(page);
  const state = { fail: false, empty: false, messageRequests: 0, readReceipts: [], pages: [], groups: [
    room('ride-one', 'Morning riders', 'Meet at the cafe', 2, '2026-10-18T09:00:00Z'),
    room('ride-two', 'Evening riders', 'See you soon', 0, '2026-10-19T10:00:00Z'),
    room('ride-empty', 'New riders', null, 0),
  ] };
  await page.route('**/api/v1/chat/**', route => {
    const request = route.request(), url = new URL(request.url());
    const endpoint = url.pathname.split('/').at(-1);
    if (endpoint === 'conversations') {
      const pageNumber = Number(url.searchParams.get('page')); state.pages.push(pageNumber);
      if (state.fail) return route.fulfill({ status: 503, json: { message: 'Messages are temporarily unavailable' } });
      return route.fulfill({ json: { version: 1, page: pageNumber, conversations: state.empty ? [] : pageNumber === 0 ? state.groups : [room('ride-third', 'Weekend riders', 'Bring water', 1, '2026-10-17T09:00:00Z')], has_more: !state.empty && pageNumber === 0 } });
    }
    if (endpoint === 'inbox') return route.fulfill({ json: { messages: [], next_page: 0 } });
    if (endpoint === 'events') return route.fulfill({ status: 503, json: {} });
    if (endpoint === 'messages') { state.messageRequests++; return route.fulfill({ json: { version: 2, messages: [], cleared_through: '0', has_more: false } }); }
    if (endpoint === 'receipts') { if (request.method() === 'POST' && request.postDataJSON().state === 'read') state.readReceipts.push(request.postDataJSON()); return route.fulfill({ json: [] }); }
    return route.fulfill({ status: 404, json: {} });
  });
  return state;
}

test('Messages is reachable on a phone and lists paged group previews without reading their messages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const state = await installMessages(page);
  await page.goto('/rides');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('dialog', { name: 'Navigation', exact: true }).getByRole('link', { name: 'Messages', exact: true }).click();
  await expect(page).toHaveURL(/\/messages$/);
  const list = page.getByRole('list', { name: 'Ride conversations' });
  await expect(list.locator('li')).toHaveCount(3);
  await expect(list.locator('li').first()).toContainText('Evening riders');
  await expect(page.getByLabel('2 unread messages')).toBeVisible();
  expect(state.messageRequests).toBe(0); expect(state.readReceipts).toHaveLength(0);
  expect(await page.locator('main').evaluate(element => element.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Unread', exact: true }).click();
  await expect(list.locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Load more groups' }).click();
  await expect(list.locator('li')).toHaveCount(2);
  expect(state.pages).toContain(1);
  await page.getByRole('searchbox', { name: 'Search loaded groups' }).fill('Bring water');
  await expect(list.locator('li')).toHaveCount(1);
  await expect(list).toContainText('Weekend riders');
  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: 'Unread', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unread', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(list.locator('li')).toHaveCount(4);
  await expect.poll(async () => (await list.locator('li').first().boundingBox())?.height || 0).toBeGreaterThan(70);
  await page.getByRole('heading', { name: 'Messages', exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('messages-phone.png') });
  await list.getByRole('link', { name: /Morning riders/ }).click();
  await expect(page).toHaveURL(/\/rides\/ride-one\/chat$/);
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled();
  await expect(page.getByRole('heading', { name: mobileRide.title })).toBeVisible();
  await page.getByRole('link', { name: 'Back to messages', exact: true }).click();
  await expect(page).toHaveURL(/\/messages$/);
  await expect(page.getByRole('heading', { name: 'Messages', exact: true })).toBeVisible();
});

test('group swipe actions and keyboard menu open the same destinations with reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installMessages(page);
  await page.goto('/messages');
  const first = page.getByRole('list', { name: 'Ride conversations' }).locator('li').first();
  const content = first.getByRole('link').locator('..').locator('..');
  await expect(first).toContainText('Evening riders');
  await expect(content).toHaveCSS('touch-action', 'pan-y');
  const bounds = await content.boundingBox(), x = bounds.x + bounds.width * .8, y = bounds.y + bounds.height / 2;
  // An interrupted gesture must return home, even beyond the full-swipe threshold.
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x - 12, y); await page.mouse.move(bounds.x + 5, y, { steps: 12 });
  await content.dispatchEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', isPrimary: true });
  await page.mouse.up();
  await expect.poll(() => content.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m41)).toBe(0);
  await expect(page).toHaveURL(/\/messages$/);
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x - 12, y); await page.mouse.move(x - 98, y, { steps: 12 });
  await page.waitForTimeout(120); await page.mouse.up();
  await expect.poll(() => content.evaluate(element => new DOMMatrix(getComputedStyle(element).transform).m41)).toBeLessThan(-65);
  await expect(page).toHaveURL(/\/messages$/);
  await first.locator('button[aria-hidden="true"]').filter({ hasText: 'View ride' }).click();
  await expect(page).toHaveURL(/\/rides\/ride-two$/);
  await page.goto('/messages');
  const more = page.getByRole('button', { name: 'More actions for Evening riders' });
  await more.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Open chat' })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(more).toBeFocused();
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/rides\/ride-two\/chat$/);
});

test('inbox errors can retry into an honest empty state and desktop navigation includes Messages', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const state = await installMessages(page); state.fail = true;
  await page.goto('/messages');
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Messages', exact: true })).toHaveAttribute('aria-current', 'page');
  const retry = page.getByRole('button', { name: 'Retry messages' });
  await expect(retry).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your ride conversations will appear here' })).toHaveCount(0);
  state.fail = false; state.empty = true; await retry.click();
  await expect(page.getByRole('heading', { name: 'Your ride conversations will appear here' })).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Load more groups' })).toHaveCount(0);
});
