import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser } from './fixtures/mobile';

const meetup = {
  id: 'club-meetup', creator_id: mobileUser.id, title: 'Sunday club breakfast',
  description: 'Meet other riders for breakfast.', event_type: 'MEETUP', status: 'PUBLISHED',
  start_at: '2030-05-06T08:00:00Z', attendee_count: 2, visibility: 'UNLISTED',
  location: { location_name: 'Club cafe', city: 'Kochi', country: 'India', latitude: 9.93, longitude: 76.26 },
};

test('a signed-out friend can open a shared link and loses access when the event becomes private', async ({ page }) => {
  let accessible = true;
  await page.route('**/api/v1/events/club-meetup', route => route.fulfill(
    accessible ? { json: meetup } : { status: 404, json: { error: 'event not found' } },
  ));
  await page.goto('/events/club-meetup');
  await expect(page.getByRole('heading', { name: meetup.title })).toBeVisible();
  accessible = false;
  await page.reload();
  await expect(page.getByRole('heading', { name: /event (not found|unavailable)/i })).toBeVisible();
  await expect(page.getByText(meetup.title)).toHaveCount(0);
});

test('an organizer must confirm before publishing a link-only event to discovery', async ({ page }) => {
  await installMobileFixtures(page);
  const writes = [];
  let saved = meetup;
  await page.route('**/api/v1/events/club-meetup', route => {
    if (route.request().method() === 'PATCH') {
      const update = route.request().postDataJSON();
      writes.push(update);
      saved = { ...saved, visibility: update.visibility };
    }
    return route.fulfill({ json: saved });
  });
  await page.goto('/events/club-meetup/edit');
  const audience = page.getByLabel('Event visibility');
  await expect(audience).toHaveValue('UNLISTED');
  await audience.selectOption('PUBLIC');
  const save = page.getByRole('button', { name: 'Save Changes' });
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: /make this event public/i })).toBeVisible();
  expect(writes).toHaveLength(0);
  await page.getByRole('checkbox', { name: /anyone can find and view/i }).check();
  await save.click();
  await expect(page).toHaveURL(/\/events\/club-meetup$/);
  await expect(page.getByRole('heading', { name: meetup.title })).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ visibility: 'PUBLIC', confirm_publication: true });
});
