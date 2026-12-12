import { test, expect } from './fixtures/test';
import { chooseDate } from './fixtures/datePicker';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

const rideCollection = /\/api\/v1\/rides(?:\?.*)?$/;

async function seedRouteDraft(page, departure = { departure_mode: 'IMMEDIATE' }) {
  let saved = { revision: 1, draft: {
    title: '', privacy: 'PUBLIC', step: 1, ...departure,
    waypoints: [
      { id: 'start', name: 'Kollam, Kerala, India', latitude: 8.8932, longitude: 76.5864 },
      { id: 'finish', name: 'Vagamon Heights, Kerala, India', latitude: 9.6865, longitude: 76.906 },
    ],
  } };
  await page.route('**/api/v1/rides/me/draft', route => {
    if (route.request().method() === 'PUT') {
      const request = route.request().postDataJSON();
      expect(request.expected_revision).toBe(saved.revision);
      saved = { revision: saved.revision + 1, draft: request.draft };
    }
    return route.fulfill({ json: saved });
  });
  return changes => {
    saved = { revision: saved.revision + 1, draft: changes ? { ...saved.draft, ...changes } : null };
  };
}

test.beforeEach(({ page }) => {
  page.on('pageerror', error => console.log(`Browser exception: ${error.stack}`));
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) console.log(`Browser error: ${message.text()}`); });
});

for (const width of [320, 1280]) {
  test(`ride review at ${width}px traps focus, preserves editing and retries a failed publish`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 900 });
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' });
    await installMobileFixtures(page);
    const replaceSaved = await seedRouteDraft(page);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    let complete;
    const attempts = [];
    const initialError = width === 320 ? 'Please try publishing again' : 'Could not confirm publication.';
    await page.route(rideCollection, async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const { searchParams } = new URL(route.request().url());
      const payload = route.request().postDataJSON();
      attempts.push({ revision: searchParams.get('draft_revision'), id: searchParams.get('draft_request_id'), payload });
      if (attempts.length === 1) {
        return width === 320
          ? route.fulfill({ status: 503, json: { message: initialError } })
          : route.fulfill({ status: 200, json: [] });
      }
      await new Promise(resolve => { complete = resolve; });
      replaceSaved(null);
      return route.fulfill({ status: 201, json: { ...mobileRide, title: payload.title } });
    });
    await page.goto('/rides'); await page.getByRole('button', { name: 'Plan a ride', exact: true }).click();
    await page.getByLabel('Ride Title').fill('Weekend ride with friends');
    await page.getByRole('button', { name: 'Next: Route Details' }).click();
    const trigger = page.getByRole('button', { name: 'Next: Review Ride' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Review your ride' });
    await expect(dialog).toBeVisible(); await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.getByText('Weekend ride with friends', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Kollam, Kerala, India', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused();
    await page.keyboard.press('Shift+Tab'); await expect(dialog.getByRole('button', { name: 'Publish Ride' })).toBeFocused();
    await page.keyboard.press('Tab'); await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused();
    expect(await page.locator('body').evaluate(el => getComputedStyle(el).overflow)).toBe('hidden');
    const box = await dialog.boundingBox(); expect(box.x).toBeGreaterThanOrEqual(15); expect(box.x + box.width).toBeLessThanOrEqual(width - 15);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`ride-review-${width}.png`) });
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
    await expect(page.getByPlaceholder('Search starting point...')).toHaveValue('Kollam, Kerala, India');
    await trigger.click(); await dialog.getByRole('button', { name: 'Back to editing' }).click(); await expect(dialog).toHaveCount(0);
    await trigger.click(); await dialog.getByRole('button', { name: 'Publish Ride' }).click();
    await expect(dialog.getByRole('alert')).toContainText(initialError);
    await dialog.getByRole('button', { name: 'Publish Ride' }).click(); await expect.poll(() => attempts.length).toBe(2);
    await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    await page.keyboard.press('Escape'); await expect(dialog).toBeVisible();
    await page.mouse.click(5, 5); await expect(dialog).toBeVisible();
    complete();
    await expect(dialog).toHaveCount(0);
    expect(Number(attempts[0].revision)).toBeGreaterThan(0);
    expect(attempts[0].id).toBeTruthy();
    expect(attempts[1]).toEqual(attempts[0]);
    expect(errors).toEqual([]);
  });
}

async function publishAtDeadline(publish) {
  await expect(publish).toBeEnabled();
  // Simulate a rider clicking as the selected departure expires, with real
  // animation timers and the button's normal disabled-state behavior.
  await publish.evaluate((button, now) => {
    Date.now = () => now;
    button.click();
  }, Date.parse('2027-01-16T08:31:00+05:30'));
}

test.describe('India ride planning', () => {
  test.use({ timezoneId: 'Asia/Kolkata', reducedMotion: 'reduce' });

  test('Back to editing from an expired review preserves the title and route', async ({ page }) => {
    await installMobileFixtures(page);
    await seedRouteDraft(page, { departure_mode: 'SCHEDULED', departure_date: '2027-01-16', departure_time: '08:30' });
    await page.clock.setFixedTime(new Date('2027-01-16T08:28:00+05:30'));
    await page.route('**/api/v1/geocoding/search?**', route => route.fulfill({ json: { results: [
      { name: 'Kochi International Airport', latitude: 10.1522, longitude: 76.4019 },
    ] } }));
    const requests = [];
    await page.route(rideCollection, async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      requests.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { ...mobileRide, ...requests[0] } });
    });
    await page.goto('/rides');
    await page.getByRole('button', { name: 'Plan a ride', exact: true }).click();
    await page.getByLabel('Ride Title').fill('Kochi club departure');
    await page.getByRole('button', { name: 'Next: Route Details' }).click();
    await page.getByPlaceholder('Search destination...').fill('Kochi International Airport');
    const destination = page.getByRole('group', { name: 'Destination' });
    await destination.getByRole('button', { name: 'Find places' }).click();
    await destination.getByRole('button', { name: /^Kochi International Airport/ }).click();
    await page.getByRole('button', { name: 'Next: Review Ride' }).click();
    const review = page.getByRole('dialog', { name: 'Review your ride' });
    await expect(review).toContainText('Kochi International Airport');
    await publishAtDeadline(review.getByRole('button', { name: 'Publish Ride' }));
    await expect(review.getByRole('alert')).toContainText('must be in the future');
    await expect(review.getByRole('button', { name: 'Publish Ride' })).toBeDisabled();
    expect(requests).toHaveLength(0);
    await review.getByRole('button', { name: 'Back to editing' }).click();
    await expect(review).toBeHidden();
    await expect(page.getByLabel('Ride Title')).toHaveValue('Kochi club departure');
    await page.getByLabel('Departure', { exact: true }).selectOption('IMMEDIATE');
    await page.getByRole('button', { name: 'Next: Route Details' }).click();
    await expect(page.getByPlaceholder('Search destination...')).toHaveValue('Kochi International Airport');
    await page.getByRole('button', { name: 'Next: Review Ride' }).click();
    await review.getByRole('button', { name: 'Publish Ride' }).click();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0]).toMatchObject({ title: 'Kochi club departure', departure_mode: 'IMMEDIATE', scheduled_at: null });
  });

  test('a stale map review keeps the route while the leader changes departure', async ({ page }) => {
    await installMobileFixtures(page);
    await seedRouteDraft(page, { departure_mode: 'SCHEDULED', departure_date: '2027-01-16', departure_time: '08:30' });
    await page.clock.setFixedTime(new Date('2027-01-16T08:28:00+05:30'));
    const requests = [];
    await page.route(rideCollection, async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      requests.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { ...mobileRide, ...requests[0] } });
    });
    await page.goto('/rides');
    await page.getByRole('button', { name: 'Plan a ride', exact: true }).click();
    await page.getByLabel('Ride Title').fill('Vagamon breakfast ride');
    await page.getByRole('button', { name: 'Next: Route Details' }).click();
    await page.getByRole('button', { name: 'Open Map' }).click();
    await page.getByRole('button', { name: 'Review Ride', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Review Ride Details' });
    const publish = review.getByRole('button', { name: 'Publish Ride' });
    await publishAtDeadline(publish);
    await expect(review.getByRole('alert')).toContainText('must be in the future');
    await expect(publish).toBeDisabled();
    expect(requests).toHaveLength(0);
    await chooseDate(page, 'Ride Date & Time', '2027-01-17');
    await expect(publish).toBeEnabled();
    await expect(review.getByRole('alert')).toHaveCount(0);
    await review.getByLabel('Departure', { exact: true }).selectOption('IMMEDIATE');
    await publish.click();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0]).toMatchObject({
      title: 'Vagamon breakfast ride', departure_mode: 'IMMEDIATE', scheduled_at: null,
      waypoints: [{ location_name: 'Kollam, Kerala, India' }, { location_name: 'Vagamon Heights, Kerala, India' }],
    });
  });
});

test('a restored map draft preserves visibility and requires a choice for an unsupported setting', async ({ page }) => {
  await installMobileFixtures(page);
  const replaceSaved = await seedRouteDraft(page);
  let submitted;
  await page.route(rideCollection, route => {
    if (route.request().method() !== 'POST') return route.fallback();
    submitted = route.request().postDataJSON();
    replaceSaved(null);
    return route.fulfill({ status: 201, json: { ...mobileRide, ...submitted } });
  });
  await page.goto('/rides');
  await page.getByRole('button', { name: 'Plan a ride', exact: true }).click();
  await page.getByLabel('Ride Title').fill('Club members ride');
  await page.getByLabel('Visibility').selectOption('PRIVATE');
  await page.getByRole('button', { name: 'Next: Route Details' }).click();
  await page.getByRole('button', { name: 'Open Map' }).click();
  const openReview = page.getByRole('button', { name: 'Review Ride', exact: true });
  const review = page.getByRole('dialog', { name: 'Review Ride Details' });
  await openReview.click();
  await expect(review.getByLabel('Visibility')).toHaveValue('PRIVATE');
  await page.reload();
  await openReview.click();
  await expect(review.getByLabel('Visibility')).toHaveValue('PRIVATE');
  // Simulate an older client whose saved draft uses a retired audience.
  replaceSaved({ privacy: 'publıc' });
  await page.reload();
  await openReview.click();
  await expect(review.getByLabel('Visibility')).toHaveValue('');
  await expect(review.getByRole('alert')).toContainText('Choose Public or Private');
  await expect(review.getByRole('button', { name: 'Publish Ride' })).toBeDisabled();
  expect(submitted).toBeUndefined();
  await review.getByLabel('Visibility').selectOption('PRIVATE');
  await review.getByRole('button', { name: 'Publish Ride' }).click();
  await expect.poll(() => submitted?.privacy).toBe('PRIVATE');
  expect(submitted.title).toBe('Club members ride');
  await expect(page).toHaveURL(/\/rides\/ride-one$/);
});

test('ride deletion cancels without a request and keeps failures available for retry', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await installMobileFixtures(page); let deleted = 0;
  await page.route('**/api/v1/rides/ride-one', route => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    deleted++; return deleted === 1 ? route.fulfill({ status: 500, json: { message: 'Ride could not be deleted' } }) : route.fulfill({ status: 204 });
  });
  await page.goto('/rides/ride-one'); const trigger = page.getByRole('button', { name: 'Delete Ride', exact: true });
  await trigger.click(); const dialog = page.getByRole('dialog', { name: 'Delete this group ride?' });
  await expect(dialog).toBeFocused(); await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused(); expect(deleted).toBe(0);
  await trigger.click(); await dialog.getByRole('button', { name: 'Delete ride', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Ride could not be deleted');
  await dialog.getByRole('button', { name: 'Delete ride', exact: true }).click();
  await expect(dialog).toHaveCount(0); await expect(page).toHaveURL(/\/rides$/); expect(deleted).toBe(2);
});

test('invite dialog validates email, retains failed invitations and returns focus', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 600 }); await installMobileFixtures(page); const invites = [];
  await page.route('**/api/v1/rides/ride-one/invite', route => {
    invites.push(route.request().postDataJSON());
    return invites.length === 1 ? route.fulfill({ status: 503, json: { message: 'Invitation service unavailable' } }) : route.fulfill({ json: {} });
  });
  await page.goto('/rides/ride-one'); const trigger = page.getByRole('button', { name: 'Invite', exact: true }); await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Invite Rider' });
  await dialog.getByLabel('Rider email').fill('invalid'); await dialog.getByRole('button', { name: 'Send Invite' }).click(); expect(invites).toHaveLength(0);
  await dialog.getByLabel('Rider email').fill('friend@example.com'); await dialog.getByRole('button', { name: 'Send Invite' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Invitation service unavailable');
  await expect(dialog.getByLabel('Rider email')).toHaveValue('friend@example.com');
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
  await trigger.click(); await dialog.getByRole('button', { name: 'Send Invite' }).click(); await expect(dialog).toHaveCount(0);
  expect(invites).toEqual([{ invitee_email: 'friend@example.com' }, { invitee_email: 'friend@example.com' }]);
});

test('admin deletion identifies the user and cannot close or repeat while pending', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 }); await installMobileFixtures(page);
  const other = { id: 'other-user', full_name: 'Other Rider', email: 'other@example.com', role: 'ROLE_USER', is_active: true };
  await page.route('**/api/v1/admin/users?**', route => route.fulfill({ json: [mobileUser, other] }));
  let calls = 0, complete;
  await page.route('**/api/v1/admin/users/other-user', async route => { calls++; await new Promise(resolve => { complete = resolve; }); return route.fulfill({ status: 403, json: { message: 'Deletion not allowed' } }); });
  await page.goto('/admin'); await page.getByRole('button', { name: 'User Management', exact: true }).click();
  const trigger = page.getByRole('button', { name: 'Delete Other Rider' }); await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Delete this user?' }); await expect(dialog).toContainText('Other Rider');
  await dialog.getByRole('button', { name: 'Delete user', exact: true }).click(); await expect.poll(() => calls).toBe(1);
  await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeDisabled(); await page.keyboard.press('Escape'); await expect(dialog).toBeVisible();
  complete(); await expect(dialog.getByRole('alert')).toHaveText('Deletion not allowed');
  await dialog.getByRole('button', { name: 'Cancel' }).click(); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
});

test('deleting an account removes its created rides and refreshes other ride participants', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await installMobileFixtures(page);
  const other = { id: 'other-user', full_name: 'Removed Rider', email: 'removed@example.com', role: 'ROLE_USER', is_active: true };
  let deleted = false;
  const people = () => [{ user_id: mobileUser.id, full_name: mobileUser.full_name, status: 'ACCEPTED' },
    ...(deleted ? [] : [{ user_id: other.id, full_name: other.full_name, status: 'ACCEPTED' }])];
  const currentRide = () => ({ ...mobileRide, participant_count: people().length, participants: people() });
  const ownedRide = { ...mobileRide, id: 'owned-ride', creator_id: other.id, title: 'Removed leader ride', participant_count: 1, participants: [people()[1]] };
  await page.route('**/api/v1/rides?**', route => route.fulfill({ json: [currentRide(), ...(deleted ? [] : [ownedRide])] }));
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: currentRide() }));
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: people() }));
  await page.route('**/api/v1/admin/users?**', route => route.fulfill({ json: deleted ? [mobileUser] : [mobileUser, other] }));
  await page.route('**/api/v1/admin/users/other-user', route => { deleted = true; return route.fulfill({ status: 204 }); });
  await page.goto('/rides');
  await expect(page.getByRole('heading', { name: ownedRide.title, exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /^2 riders/ })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('link', { name: 'Admin', exact: true }).click();
  await page.getByRole('button', { name: 'User Management', exact: true }).click();
  await page.getByRole('button', { name: 'Delete Removed Rider' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Delete this user?' });
  await expect(confirmation).toContainText('every ride they created');
  await confirmation.getByRole('button', { name: 'Delete user', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Delete this user?' })).toHaveCount(0);
  // Safari may scroll the table while its focused row disappears; scroll up to reveal the auto-hiding header.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('link', { name: 'Rides', exact: true }).click();
  await expect(page.getByRole('heading', { name: ownedRide.title, exact: true })).toHaveCount(0);
  await expect(page.getByRole('img', { name: /^1 rider/ })).toBeVisible();
  await page.getByRole('heading', { name: mobileRide.title }).click();
  const sheet = page.getByRole('dialog', { name: mobileRide.title, exact: true });
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  await expect(sheet.getByRole('heading', { name: 'Participants (1)' })).toBeVisible();
  await expect(sheet.getByText('Removed Rider', { exact: true })).toHaveCount(0);
});

test('reopening a ride from an old public listing rechecks access before showing its details', async ({ page }) => {
  await installMobileFixtures(page);
  const ride = { ...mobileRide, privacy: 'PUBLIC', creator_id: 'another-leader' };
  let isPrivate = false;
  await page.route('**/api/v1/rides?**', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('mineOnly') === 'true') return route.fulfill({ json: [] });
    return route.fulfill({ json: { data: [ride], page: 0, total: 1, total_pages: 1 } });
  });
  await page.route('**/api/v1/rides/ride-one', route => isPrivate
    ? route.fulfill({ status: 403, json: { message: 'Only ride members can view this private ride' } })
    : route.fulfill({ json: ride }));
  await page.goto('/rides');
  const title = page.getByRole('heading', { name: ride.title, exact: true });
  await title.click();
  const sheet = page.getByRole('dialog', { name: ride.title, exact: true });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Close ride details' }).click();
  await expect(sheet).toHaveCount(0);
  isPrivate = true;
  await title.click();
  await expect(page.getByText('Only ride members can view this private ride', { exact: true })).toBeVisible();
  await expect(sheet).toHaveCount(0);
});
