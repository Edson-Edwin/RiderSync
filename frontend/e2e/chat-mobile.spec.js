import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser, mobileRide } from './fixtures/mobile';

test.beforeEach(({ page }) => {
  page.on('pageerror', error => console.log(`Browser exception: ${error.stack}`));
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) console.log(`Browser error: ${message.text()}`); });
});

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
const makeMessage = (sequence, content, sender = mobileUser.id) => ({ id: `msg-${sequence}`, sequence: String(sequence), ride_id: 'ride-one', sender_id: sender, sender_name: sender === mobileUser.id ? mobileUser.full_name : 'Anita <rider>', content, timestamp: '2026-10-18T09:30:00Z', recipient_count: 1, delivered_count: 0, read_count: 0, delivered_to_me: false, read_by_me: false });

async function installChat(page, initial = []) {
  await installMobileFixtures(page);
  const state = { messages: initial, cutoff: 0, acknowledgements: [], keys: [], failSend: false, denied: false };
  await page.route('**/api/v1/chat/**', route => {
    const request = route.request(), url = new URL(request.url());
    const endpoint = url.pathname.split('/').at(-1);
    if (endpoint === 'events') return route.fulfill({ status: 503, json: { message: 'Poll recovery fixture' } });
    if (endpoint === 'inbox') return route.fulfill({ json: { messages: [], next_page: 0 } });
    if (state.denied) return route.fulfill({ status: 403, json: { message: 'Join this ride to use its group chat.' } });
    if (endpoint === 'messages') {
      if (request.method() === 'POST') {
        state.keys.push(request.headers()['idempotency-key']);
        if (state.failSend) return route.fulfill({ status: 400, json: { message: 'Connection interrupted; retry your message.' } });
        const key = state.keys.at(-1);
        let message = state.messages.find(m => m.client_id === key);
        if (!message) { message = { ...makeMessage(state.messages.length + 1, request.postDataJSON().content), client_id: key }; state.messages.push(message); }
        return route.fulfill({ status: 201, json: message });
      }
      const before = Number(url.searchParams.get('before_sequence')) || Infinity;
      const all = state.messages.filter(m => Number(m.sequence) > state.cutoff && Number(m.sequence) < before);
      return route.fulfill({ json: { version: 2, messages: all.slice(-50), cleared_through: String(state.cutoff), has_more: all.length > 50 } });
    }
    if (endpoint === 'receipts') {
      if (request.method() === 'GET') return route.fulfill({ json: state.messages.filter(m => m.sender_id === mobileUser.id && url.searchParams.getAll('message_id').includes(m.id)) });
      const body = request.postDataJSON(); state.acknowledgements.push(body);
      state.messages.filter(m => body.message_ids.includes(m.id)).forEach(m => { m.delivered_to_me = true; if (body.state === 'read') m.read_by_me = true; });
      return route.fulfill({ json: { updated: 1 } });
    }
    if (endpoint === 'clear') { state.cutoff = Math.max(state.cutoff, Number(request.postDataJSON().through_sequence)); return route.fulfill({ json: { cleared_through: String(state.cutoff) } }); }
    return route.fulfill({ status: 404, json: {} });
  });
  return state;
}

test('mobile group chat sends messages, shows sender/time and truthful single, double and blue ticks', async ({ page }) => {
  const state = await installChat(page, [makeMessage(1, '<script>alert("no")</script> Hello 👋', 'anita')]);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/rides/ride-one/chat');
  await page.getByRole('textbox', { name: 'Message', exact: true }).click();
  await expect(page.getByText('Anita <rider>', { exact: true })).toBeVisible();
  await expect(page.getByText('<script>alert("no")</script> Hello 👋', { exact: true })).toBeVisible();
  await expect(page.locator('time').first()).toHaveAttribute('datetime', '2026-10-18T09:30:00Z');
  await expect.poll(() => state.acknowledgements.some(ack => ack.state === 'read' && ack.message_ids.includes('msg-1'))).toBe(true);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Meet at the start 🏍️');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Sent', exact: true })).toBeVisible();
  state.messages[1].delivered_count = 1;
  await expect(page.getByRole('img', { name: 'Delivered to everyone', exact: true })).toBeVisible({ timeout: 8000 });
  state.messages[1].read_count = 1;
  const blue = page.getByRole('img', { name: 'Read by everyone', exact: true });
  await expect(blue).toBeVisible({ timeout: 8000 });
  await expect(blue).toHaveCSS('color', 'rgb(11, 118, 197)');
  expect(errors).toEqual([]);
  expect(await page.locator('main').first().evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: '/tmp/ridersync-ride-chat-mobile.png' });
});

test('summarizes recent ride changes on a narrow screen and references the original message', async ({ page }) => {
  await installChat(page, [makeMessage(1, 'Correction: meet at Gate B at 7.', 'anita')]);
  await page.route('**/chat/messages?**summary=recent**', route => route.fulfill({ json: {
    version: 1, ride_id: 'ride-one', scope: 'recent', verification: 'PASS', message_count: 1,
    highlights: [{ category: 'correction', text: 'Correction: meet at Gate B at 7.', source_ids: ['msg-1'] }],
    tasks: [], sources: [{ id: 'msg-1', sender_name: 'Anita', text: 'Correction: meet at Gate B at 7.' }],
  } }));
  await page.goto('/rides/ride-one/chat');
  const trigger = page.getByRole('button', { name: 'Summarize chat' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Chat summary' });
  await expect(dialog.getByText('Revised plan')).toBeVisible();
  await dialog.getByText('View source message').click();
  await expect(dialog.locator('blockquote')).toContainText('Anita');
  await expect(dialog.locator('blockquote')).toContainText('Gate B at 7');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('failed messages retry with the same identity and clearing retains newly arriving messages', async ({ page }) => {
  const state = await installChat(page);
  await page.goto('/rides/ride-one/chat');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled();
  state.failSend = true;
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Hello riders');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry message' })).toBeVisible();
  state.failSend = false;
  await page.getByRole('button', { name: 'Retry message' }).click();
  await expect(page.getByText('Hello riders', { exact: true })).toHaveCount(1);
  expect(state.keys).toHaveLength(2); expect(state.keys[0]).toBe(state.keys[1]);
  await page.getByRole('button', { name: 'Clear chat for me', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Clear chat for me?' });
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Escape'); await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Clear chat for me', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Clear chat for me', exact: true }).click();
  state.messages.push(makeMessage(2, 'New arrival stays', 'anita'));
  await dialog.getByRole('button', { name: 'Clear for me', exact: true }).click();
  await expect(page.getByText('Hello riders', { exact: true })).toHaveCount(0);
  await expect(page.getByText('New arrival stays', { exact: true })).toBeVisible();
  expect(state.messages).toHaveLength(2);
  await page.reload();
  await expect(page.getByText('Hello riders', { exact: true })).toHaveCount(0);
  await expect(page.getByText('New arrival stays', { exact: true })).toBeVisible();
});

test('only visible messages are read and earlier history loads without losing the scroll position', async ({ page }) => {
  const state = await installChat(page, Array.from({ length: 65 }, (_, i) => makeMessage(i + 1, `Message ${i + 1} ${'long content '.repeat(15)}`, 'anita')));
  await page.goto('/rides/ride-one/chat'); await page.getByRole('textbox', { name: 'Message', exact: true }).click();
  await expect(page.locator('[data-message-id="msg-65"]')).toBeVisible();
  await expect.poll(() => state.acknowledgements.filter(ack => ack.state === 'read').flatMap(ack => ack.message_ids).includes('msg-65')).toBe(true);
  expect(state.acknowledgements.filter(ack => ack.state === 'read').flatMap(ack => ack.message_ids)).not.toContain('msg-16');
  await page.getByRole('button', { name: 'Load earlier messages' }).click();
  await expect(page.locator('[data-message-id="msg-1"]')).toHaveCount(1);
  await expect(page.locator('[data-message-id]')).toHaveCount(65);
  await expect(page.getByRole('button', { name: 'Load earlier messages' })).toHaveCount(0);
});

test('membership errors block sending and short mobile viewports keep the composer usable', async ({ page }) => {
  const state = await installChat(page); state.denied = true;
  await page.goto('/rides/ride-one/chat');
  await expect(page.getByRole('alert')).toContainText('Join this ride');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeDisabled();
  state.denied = false;
  await page.reload();
  await page.setViewportSize({ width: 320, height: 320 });
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Mobile keyboard message');
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeInViewport();
  expect(await page.locator('main').first().evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(321);
});

test('an accepted rider can open group chat from the ride details', async ({ page }) => {
  await installChat(page);
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: { ...mobileRide, creator_id: 'another-creator' } }));
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: [{ user_id: mobileUser.id, full_name: mobileUser.full_name, status: 'ACCEPTED' }] }));
  await page.goto('/rides/ride-one');
  await page.getByRole('link', { name: 'Ride group chat', exact: true }).click();
  await expect(page).toHaveURL(/\/rides\/ride-one\/chat$/);
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled();
});

test('idle chat keeps access checks active without refetching full ride or roster', async ({page}) => {
  const state = await installChat(page);
  const reads = [];
  let revision = 'initial';
  await page.route('**/api/v1/rides/ride-one/membership', route => route.fulfill({json:{member:!state.denied,chat_revision:revision}}));
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/\/rides\/ride-one(?:\/participants)?$/.test(path)) reads.push(path);
  });
  await page.clock.install();
  await page.goto('/rides/ride-one/chat');
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeEnabled();
  await expect.poll(() => reads.some(path => path.endsWith('/participants'))).toBe(true);
  await page.clock.runFor(6000);
  const baseline = reads.length;
  await page.clock.runFor(60000);
  expect(reads.length).toBe(baseline);
  revision = 'roster-updated';
  await page.clock.runFor(6000);
  await expect.poll(() => reads.length).toBeGreaterThan(baseline);
  state.denied = true;
  await page.clock.runFor(6000);
  await expect(page.getByRole('textbox',{name:'Message',exact:true})).toBeDisabled();
  await expect(page.getByRole('alert')).toBeVisible();
});
