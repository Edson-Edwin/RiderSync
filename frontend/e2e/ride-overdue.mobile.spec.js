import { test, expect } from './fixtures/test';
import { chooseDate } from './fixtures/datePicker';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata', reducedMotion: 'reduce' });

test('arrives past midnight with overdue rides outside Upcoming and active rides still in progress', async ({ page }) => {
  await installMobileFixtures(page);
  await page.clock.setFixedTime(new Date('2030-01-16T00:06:00+05:30'));
  const departed = '2030-01-15T23:50:00+05:30';
  const revision = '2030-01-15T17:45:00.000142Z';
  const rides = [
    { ...mobileRide, id: 'upcoming', title: 'Tomorrow trail ride', status: 'PLANNED', schedule_state: 'UPCOMING', scheduled_at: '2030-01-16T09:00:00+05:30' },
    { ...mobileRide, id: 'waiting', title: 'Unstarted coast ride', status: 'PLANNED', schedule_state: 'OVERDUE', scheduled_at: departed, updated_at: revision },
    { ...mobileRide, id: 'active', title: 'Overnight ride', status: 'ACTIVE', schedule_state: 'ACTIVE', scheduled_at: departed },
    { ...mobileRide, id: 'cancelled', title: 'Cancelled route', status: 'CANCELLED', schedule_state: 'CANCELLED', scheduled_at: departed },
  ];
  const phases = { upcoming: ['UPCOMING', 'IMMEDIATE'], overdue: ['OVERDUE'], history: ['COMPLETED', 'CANCELLED'] };
  const writes = [];
  await page.route(/\/api\/v1\/rides(?:\?.*)?$/, route => {
    const params = new URL(route.request().url()).searchParams;
    const view = params.get('view');
    const data = phases[view] ? rides.filter(ride => phases[view].includes(ride.schedule_state)) : rides;
    return route.fulfill({ json: params.get('paginate') === 'true'
      ? { data, total: data.length, total_pages: data.length ? 1 : 0, joined_ids: data.map(ride => ride.id) }
      : data });
  });
  await page.route('**/api/v1/rides/stats/me', route => route.fulfill({ json: {
    total: 4, upcoming: rides.filter(ride => ride.schedule_state === 'UPCOMING').length, active: 1,
  } }));
  await page.route('**/api/v1/rides/waiting', route => route.fulfill({ json: rides[1] }));
  await page.route('**/api/v1/rides/waiting/leadership', route => route.fulfill({ json: { owner_id: mobileUser.id, revision: 1 } }));
  await page.route('**/api/v1/rides/waiting/updates', route => route.fulfill({ json: { updates: [], can_manage: true } }));
  await page.route('**/api/v1/rides/waiting/departure', route => {
    const { expected_updated_at, scheduled_at } = route.request().postDataJSON();
    writes.push({ expected_updated_at, scheduled_at });
    rides[1] = { ...rides[1], scheduled_at, schedule_state: 'UPCOMING', updated_at: '2030-01-15T18:37:00Z' };
    return route.fulfill({ json: rides[1] });
  });

  await page.goto('/rides');
  await expect(page.getByRole('heading', { name: 'Tomorrow trail ride' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Unstarted coast ride' })).toHaveCount(0);
  const counter = page.locator('.ride-stat-card').filter({ hasText: 'UPCOMING RIDES' }).locator('.ride-stat-value');
  await expect(counter).toHaveText('1');

  await page.getByRole('button', { name: 'My Rides', exact: true }).click();
  const active = page.locator('.ride-row').filter({ has: page.getByRole('heading', { name: 'Overnight ride' }) });
  await expect(active.getByText('In progress', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Past History', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cancelled route' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Unstarted coast ride' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Overdue', exact: true }).click();
  const overdue = page.locator('.ride-row').filter({ has: page.getByRole('heading', { name: 'Unstarted coast ride' }) });
  await expect(overdue.getByText('Overdue · not started', { exact: true })).toBeVisible();
  await overdue.getByRole('heading', { name: 'Unstarted coast ride' }).click();
  const sheet = page.getByRole('dialog', { name: 'Unstarted coast ride' });
  await sheet.getByRole('button', { name: 'Expand sheet' }).click();
  const leadership = sheet.getByRole('region', { name: 'Ride leadership' });
  await expect(leadership.getByRole('button', { name: 'Start ride' })).toBeVisible();
  await expect(leadership.getByRole('button', { name: 'Cancellation options' })).toBeVisible();
  await leadership.getByRole('button', { name: 'Reschedule ride' }).click();
  const action = page.getByRole('dialog', { name: 'Reschedule departure' });
  const save = action.getByRole('button', { name: 'Save new departure' });
  await expect(save).toBeEnabled();
  await chooseDate(page, 'New departure date', '2030-01-16');
  const time = action.getByLabel('New departure time');
  await time.fill('00:05');
  await expect(action.getByText('Ride date and departure time must be in the future.')).toBeVisible();
  await expect(save).toBeDisabled();
  expect(writes).toEqual([]);
  await time.fill('07:15');
  await save.click();
  await expect(leadership.getByText(/Departure rescheduled/)).toBeVisible();
  expect(writes).toEqual([{ expected_updated_at: revision, scheduled_at: '2030-01-16T01:45:00.000Z' }]);
  expect(rides[1].status).toBe('PLANNED');
  await sheet.getByRole('button', { name: 'Close ride details' }).click();
  await expect(overdue).toHaveCount(0);
  await page.getByRole('button', { name: 'Upcoming Rides', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Unstarted coast ride' })).toBeVisible();
  await expect(counter).toHaveText('2');
});
