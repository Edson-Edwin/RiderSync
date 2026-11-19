import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser } from './fixtures/mobile';

test.use({ timezoneId: 'Asia/Kolkata' });

test('an organizer rescheduling after midnight sees local errors and saves the correct UTC day', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-04-08T18:35:00Z')); // 00:05 on April 9 in India
  await installMobileFixtures(page);
  let event = {
    id: 'club-breakfast', creator_id: mobileUser.id, title: 'Club breakfast ride',
    description: 'Meet at the clubhouse.', event_type: 'MEETUP', status: 'PUBLISHED', visibility: 'PUBLIC',
    start_at: '2030-04-08T18:40:05.072345Z', end_at: '2030-04-08T18:57:35.123456Z',
    location: { location_name: 'Club cafe', city: 'Kochi', latitude: 9.93, longitude: 76.26 },
  };
  const writes = [];
  await page.route('**/api/v1/events/club-breakfast', route => {
    if (route.request().method() === 'PATCH') {
      const update = route.request().postDataJSON();
      writes.push(update);
      if (writes.length === 1) {
        return route.fulfill({ status: 422, json: { field: 'start_at', error: 'Choose a later start time.' } });
      }
      event = { ...event, ...update };
    }
    return route.fulfill({ json: event });
  });
  await page.goto('/events/club-breakfast/edit');
  const start = page.getByLabel('Start Time *', { exact: true });
  const save = page.getByRole('button', { name: 'Save Changes' });
  await expect(start).toHaveValue('00:10');
  await start.fill('00:01');
  await save.click();
  await expect(page.getByText(/start.*must.*future/i)).toBeVisible();
  expect(writes).toHaveLength(0);

  await start.fill('00:15');
  await save.click();
  await expect(start).toHaveAccessibleDescription('Choose a later start time.');
  await expect(start).toHaveAttribute('aria-invalid', 'true');
  await expect(page).toHaveURL(/\/edit$/);
  await start.fill('00:16');
  await save.click();
  await expect(page.getByRole('heading', { name: event.title })).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1].start_at).toBe('2030-04-08T18:46:00.000Z');
  expect(writes[1]).not.toHaveProperty('end_at');

  await page.goto('/events/club-breakfast/edit');
  await expect(start).toHaveValue('00:16');
  await expect(page.getByLabel('End Time *', { exact: true })).toHaveValue('00:27');
});
