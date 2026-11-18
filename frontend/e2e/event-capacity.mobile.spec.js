import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser } from './fixtures/mobile';

test('an organizer removes a full meetup’s limit and reopens the saved event', async ({ page }) => {
  await installMobileFixtures(page);
  let event = {
    id: 'club-breakfast', title: 'Club breakfast', creator_id: mobileUser.id,
    description: 'Meet the club for breakfast.', event_type: 'MEETUP', status: 'PUBLISHED',
    visibility: 'PUBLIC', start_at: '2099-04-09T01:30:00Z', capacity: 2, attendee_count: 2,
    location: { location_name: 'Club cafe', latitude: 9.93, longitude: 76.26 },
  };
  const writes = [];
  await page.route('**/api/v1/events/club-breakfast', route => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON();
      writes.push(patch);
      event = { ...event, ...patch };
    }
    return route.fulfill({ json: event });
  });

  await page.goto('/events/club-breakfast/edit');
  const capacity = page.getByLabel('Maximum Capacity', { exact: true });
  await expect(capacity).toHaveValue('2');
  await page.getByRole('button', { name: 'Set unlimited capacity' }).click();
  await expect(capacity).toHaveValue('');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('heading', { name: event.title })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0].capacity).toBeNull();
  await expect(page.getByText('Unlimited', { exact: true }).first()).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit Event' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Event' }).click();
  await expect(capacity).toHaveValue('');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('heading', { name: event.title })).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[1]).not.toHaveProperty('capacity');
});
