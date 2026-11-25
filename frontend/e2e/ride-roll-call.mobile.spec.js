import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

test('a stopped group records an early departure and accounts for a rider with no signal before finishing', async ({ page }) => {
  await installMobileFixtures(page);
  await page.routeWebSocket('**/ws/tracking?**', () => {});
  const ride = { ...mobileRide, privacy: 'PRIVATE', status: 'ACTIVE' };
  const people = [mobileUser, { id: 'tail', full_name: 'Kiran' }, { id: 'friend', full_name: 'Neha' }];
  const roster = people.map(p => ({ ...p, user_id: p.id, status: 'ACCEPTED', role: 'RIDER' }));
  let snapshot = {
    enabled: true, can_manage: true, ride_status: 'ACTIVE', revision: 6, phase: 'CHECKPOINT', checkpoint_name: 'Fuel stop',
    members: people.map(p => ({ user_id: p.id, membership_active: true, departure_confirmed: true, rsvp: 'GOING', checkpoint_confirmed: false, finished: false, left_early: false,
      last_seen_at: p.id === 'friend' ? new Date(Date.now() - 40 * 60000).toISOString() : null })), history: [],
  };
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: ride }));
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: roster }));
  await page.route('**/api/v1/rides/ride-one/leadership', route => route.fulfill({ json: { owner_id: mobileUser.id, revision: 0, offers: [], history: [] } }));
  await page.route('**/api/v1/rides/ride-one/roll-call', route => route.fulfill({ json: snapshot }));
  await page.route('**/api/v1/rides/ride-one/roll-call/actions', route => {
    const { action, user_id: target, revision, note } = route.request().postDataJSON();
    expect(revision).toBe(snapshot.revision);
    if (target) expect(note.trim()).not.toBe('');
    const id = target || mobileUser.id;
    const phase = action === 'OPEN_FINISH' ? 'FINISH' : snapshot.phase;
    const members = snapshot.members.map(m => {
      if (m.user_id !== id) return m;
      if (action === 'LEAVE_EARLY') return { ...m, left_early: true };
      if (action === 'CONFIRM') return phase === 'FINISH' ? { ...m, finished: true } : { ...m, checkpoint_confirmed: true };
      return m;
    });
    snapshot = { ...snapshot, phase, members, revision: revision + 1, history: [{ action, id: revision + 1, actor_id: mobileUser.id,
      user_id: id, phase, note, checkpoint_name: phase === 'FINISH' ? null : snapshot.checkpoint_name }, ...snapshot.history] };
    return route.fulfill({ json: snapshot });
  });
  await page.goto('/rides/ride-one');
  await page.getByRole('button', { name: 'Expand sheet' }).click();
  const panel = page.getByRole('region', { name: 'Roll call', exact: true });
  const btn = name => panel.getByRole('button', { name, exact: true });
  const end = page.getByRole('button', { name: 'End ride', exact: true });
  const decide = async (trigger, label, note) => {
    await btn(trigger).click();
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    const confirm = dialog.getByRole('button', { name: label, exact: true });
    if (note) {
      await expect(confirm).toBeDisabled();
      await dialog.getByLabel('Confirmation note').fill(note);
    }
    await confirm.click();
    await expect(dialog).toBeHidden();
  };
  await expect(end).toBeDisabled();
  await btn('Check in at this stop').click();
  await expect(panel.getByText('3 riders · 2 awaiting confirmation · 0 left early · 0 finished')).toBeVisible();
  await expect(panel.getByText('Last shared location 40 minutes ago')).toBeVisible();
  await expect(btn('Open final check-out')).toBeDisabled();
  await decide('Report Kiran left early', 'Record early departure', 'Kiran told me in person before turning for home.');
  await expect(panel.getByText('3 riders · 1 awaiting confirmation · 1 left early · 0 finished')).toBeVisible();
  await decide('Confirm for Neha', 'Confirm attendance', 'Neha is at the pump with me.');
  await decide('Open final check-out', 'Open final check-out');
  await expect(end).toBeDisabled();
  await btn('Check out at the finish').click();
  await decide('Confirm for Neha', 'Confirm attendance', 'Met Neha at the destination.');
  await expect(end).toBeEnabled();
  await btn('Roll-call history').click();
  await expect(panel.getByText('Neha is at the pump with me.')).toBeVisible();
  await expect(panel.getByText('Met Neha at the destination.')).toBeVisible();
});

test('a late rider reconnects and chooses when to check in without sharing a GPS signal', async ({ page, context }) => {
  await installMobileFixtures(page);
  await page.routeWebSocket('**/ws/tracking?**', () => {});
  const ride = { ...mobileRide, creator_id: 'friend', privacy: 'PRIVATE', status: 'PLANNED' };
  let member = { user_id: mobileUser.id, rsvp: 'UNKNOWN', membership_active: true, departure_confirmed: false, checkpoint_confirmed: false, finished: false, left_early: false };
  let phase = 'DEPARTURE', revision = 1;
  const actions = [];
  const snapshot = () => ({ enabled: true, can_manage: false, ride_status: ride.status, phase, checkpoint_name: 'Temple gate', revision, members: [member], history: [] });
  await page.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: ride }));
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: [{ user_id: mobileUser.id, full_name: mobileUser.full_name, role: 'RIDER', status: 'ACCEPTED' }] }));
  await page.route('**/api/v1/rides/ride-one/leadership', route => route.fulfill({ json: { owner_id: 'friend', revision: 0, offers: [], history: [] } }));
  await page.route('**/api/v1/rides/ride-one/roll-call', route => route.fulfill({ json: snapshot() }));
  await page.route('**/api/v1/rides/ride-one/roll-call/actions', route => {
    const body = route.request().postDataJSON();
    actions.push(body.action); expect(body.revision).toBe(revision);
    revision++;
    member = body.action === 'RSVP_LATE' ? { ...member, rsvp: 'LATE' } : { ...member, checkpoint_confirmed: true };
    return route.fulfill({ json: snapshot() });
  });
  await page.goto('/rides/ride-one');
  await page.getByRole('button', { name: 'Expand sheet' }).click();
  const panel = page.getByRole('region', { name: 'Roll call', exact: true });
  await panel.getByRole('button', { name: 'Joining late', exact: true }).click();
  await expect(panel.getByText('Departure · No check-in recorded')).toBeVisible();
  await context.setOffline(true);
  await expect(panel.getByText(/Offline. Reconnect/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Check in for departure' })).toBeDisabled();
  phase = 'CHECKPOINT'; ride.status = 'ACTIVE'; revision++;
  await context.setOffline(false);
  const check = panel.getByRole('button', { name: 'Check in at this stop' });
  await expect(check).toBeEnabled({ timeout: 12000 });
  expect(actions).toEqual(['RSVP_LATE']);
  await expect(panel.getByText('No shared location available')).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Group attendance' })).toHaveCount(0);
  await check.click();
  await expect(panel.getByText('Temple gate · Checked in')).toBeVisible();
  expect(actions).toEqual(['RSVP_LATE', 'CONFIRM']);
});
