import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

const briefing = { experience_level: 'NEW_RIDER_FRIENDLY', pace_policy: 'REGROUP_AT_STOPS', terrain: 'PAVED', participant_cap: 2, approval_policy: 'APPROVAL_REQUIRED', pillion_policy: 'ASK_FIRST', required_gear: 'Rain layer' };
const ride = { ...mobileRide, creator_id: 'owner', title: 'First club ride', briefing, participant_count: 2, privacy: 'PUBLIC', status: 'PLANNED', updated_at: '2026-11-16T08:00:00Z' };

test('a beginner compares public rides and tracks an approval request through the waitlist', async ({ page }) => {
  await installMobileFixtures(page);
  const other = { ...ride, id: 'trail', title: 'Hill trail', briefing: { experience_level: 'EXPERIENCED', terrain: 'UNPAVED' } };
  let status = null;
  await page.route('**/api/v1/rides?**', route => {
    const params = new URL(route.request().url()).searchParams;
    const data = params.get('mineOnly') === 'true' ? [] : [ride, other];
    return route.fulfill({ json: params.get('paginate') === 'true'
      ? { data, total: data.length, total_pages: data.length ? 1 : 0, joined_ids: [] }
      : data });
  });
  await page.route('**/api/v1/rides/ride-one', r => r.fulfill({ json: ride }));
  await page.route('**/api/v1/rides/ride-one/participants', r => r.fulfill({ status: 403, json: { message: 'Members only' } }));
  await page.route('**/api/v1/rides/ride-one/membership', r => r.fulfill({ json: { member: false, status, queue_position: status === 'WAITLISTED' ? 2 : null } }));
  await page.route('**/api/v1/rides/ride-one/join', r => { status = 'REQUESTED'; return r.fulfill({ json: { status } }); });
  await page.route('**/api/v1/rides/ride-one/leave', r => { status = null; return r.fulfill({ status: 204 }); });
  await page.goto('/rides');
  const novice = page.locator('.ride-row').filter({ hasText: 'First club ride' });
  await expect(novice).toContainText('New-rider friendly');
  await expect(novice).toContainText('Up to 2 including the owner');
  await expect(page.locator('.ride-row').filter({ hasText: 'Hill trail' })).toContainText('Unpaved roads');
  await novice.getByRole('button', { name: 'REQUEST TO JOIN' }).click();
  const review = page.getByRole('dialog', { name: 'Review the briefing before joining' });
  await expect(review.getByText('Rain layer', { exact: true })).toBeVisible();
  expect(status).toBeNull();
  await review.getByRole('button', { name: 'Confirm join or request' }).click();
  await expect(review).toBeHidden();
  const sheet = page.getByRole('dialog', { name: 'First club ride' });
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  await expect(sheet.getByRole('status').filter({ hasText: 'awaiting organizer approval' })).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Ride group chat' })).toHaveCount(0);
  status = 'WAITLISTED';
  await expect(sheet.getByText(/Your position is 2/)).toBeVisible({ timeout: 12000 });
  await sheet.getByRole('button', { name: 'Cancel join request' }).click();
  await expect(sheet).toBeHidden();
  expect(status).toBeNull();
});

test('a private code previews the briefing and keeps a full ride applicant outside the member sheet', async ({ page }) => {
  await installMobileFixtures(page);
  let status = null;
  const privateRide = { ...ride, privacy: 'PRIVATE', briefing: { ...briefing, approval_policy: 'OPEN' }, waypoints: [] };
  await page.route('**/api/v1/rides/code/Club1234', r => r.fulfill({ json: privateRide }));
  await page.route('**/api/v1/rides/ride-one/membership', r => r.fulfill({ json: { status, queue_position: status ? 1 : null } }));
  await page.route('**/api/v1/rides/join-by-code/Club1234', r => { status = 'WAITLISTED'; return r.fulfill({ json: { status, queue_position: 1 } }); });
  await page.route('**/api/v1/rides/ride-one/leave', r => { status = null; return r.fulfill({ status: 204 }); });
  await page.goto('/join/Club1234');
  const preview = page.getByRole('dialog', { name: 'First club ride' });
  await expect(preview.getByText('Rain layer')).toBeVisible();
  await preview.getByRole('button', { name: 'Join waitlist' }).click();
  await expect(preview.getByText(/Your position is 1/)).toBeVisible();
  await page.reload();
  await expect(preview.getByText(/Your position is 1/)).toBeVisible();
  await preview.getByRole('button', { name: 'Cancel join request' }).click();
  await expect(preview.getByRole('button', { name: 'Join waitlist' })).toBeVisible();
  expect(status).toBeNull();
});

test('an owner approves a rider and expands a full ride from the details sheet', async ({ page }) => {
  await installMobileFixtures(page);
  await page.routeWebSocket('**/ws/tracking?**', () => {});
  const current = { ...ride, creator_id: mobileUser.id, briefing: { ...briefing } };
  let status = 'REQUESTED';
  await page.route('**/api/v1/rides/ride-one', r => r.fulfill({ json: current }));
  await page.route('**/api/v1/rides/ride-one/participants', r => r.fulfill({ json: [
    { user_id: mobileUser.id, full_name: mobileUser.full_name, status: 'ACCEPTED' }, { user_id: 'friend', full_name: 'Kiran', status: 'ACCEPTED' }, { user_id: 'rider', full_name: 'Neha', status },
  ] }));
  await page.route('**/api/v1/rides/ride-one/leadership', r => r.fulfill({ json: { owner_id: mobileUser.id, revision: 0, offers: [], history: [] } }));
  await page.route('**/api/v1/rides/ride-one/participants/rider/accept', r => { status = 'WAITLISTED'; return r.fulfill({ json: { status } }); });
  await page.route('**/api/v1/rides/ride-one/briefing', r => {
    expect(r.request().postDataJSON()).toEqual({ expected_updated_at: ride.updated_at, briefing: { participant_cap: 3 } });
    current.briefing.participant_cap = 3; status = 'ACCEPTED';
    return r.fulfill({ json: current });
  });
  await page.goto('/rides/ride-one');
  const sheet = page.getByRole('dialog', { name: 'First club ride' });
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  const leadership = sheet.getByRole('region', { name: 'Ride leadership' });
  await leadership.getByRole('button', { name: 'Approve request' }).click();
  const approval = page.getByRole('dialog', { name: 'Approve request' });
  await approval.getByRole('button', { name: 'Approve request' }).click();
  await expect(leadership.getByText('Neha · Waitlisted')).toBeVisible();
  await sheet.getByRole('button', { name: 'Edit ride briefing' }).click();
  await sheet.getByLabel('Participant cap · includes owner').fill('3');
  await sheet.getByRole('button', { name: 'Save briefing' }).click();
  await expect(sheet.getByText('Up to 3 including the owner')).toBeVisible();
  await expect(sheet.getByRole('region', { name: 'Ride participants' }).getByText('Neha')).toBeVisible();
});

test('a rider can find and cancel a private waitlist place from the requests inbox', async ({ page }) => {
  await installMobileFixtures(page);
  let waiting = true;
  await page.route('**/api/v1/rides/invitations/me', r => r.fulfill({ json: waiting ? [{
    id: 'request', ride_id: 'private-loop', ride_title: 'Night cafe ride', status: 'WAITLISTED', queue_position: 3,
  }] : [] }));
  await page.route('**/api/v1/rides/private-loop/leave', r => { waiting = false; return r.fulfill({ status: 204 }); });
  await page.goto('/rides');
  await page.getByRole('button', { name: /Invites & requests/ }).click();
  const row = page.locator('.ride-invite-row').filter({ hasText: 'Night cafe ride' });
  await expect(row.getByText(/Your position is 3/)).toBeVisible();
  await expect(row.getByRole('button', { name: 'Accept' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Cancel join request' }).click();
  await expect(page.getByText('You have no pending invitations or join requests.')).toBeVisible();
  expect(waiting).toBe(false);
});
