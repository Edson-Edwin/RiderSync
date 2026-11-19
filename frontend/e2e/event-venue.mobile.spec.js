import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser } from './fixtures/mobile';

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
  test.describe(`event relocation at ${viewport.width}px`, () => {
    test.use({ viewport, reducedMotion: 'reduce' });

    test('preview the new venue and reopen the updated pin from an attendee notice', async ({ page }) => {
      await installMobileFixtures(page);
      const oldVenue = { location_name: 'Kochi Cafe', city: 'Kochi', address: 'Beach Road', state: 'Kerala', country: 'India', latitude: 9.93, longitude: 76.26 };
      const newVenue = { location_name: 'Delhi Ride Hall', city: 'New Delhi', address: 'Janpath', state: 'Delhi', country: 'India', latitude: 28.61, longitude: 77.2 };
      let event = {
        id: 'event-one', title: 'Weekend club meetup', description: 'Meet at the club before the ride.',
        creator_id: mobileUser.id, status: 'PUBLISHED', visibility: 'PUBLIC', event_type: 'MEETUP',
        start_at: '2030-05-06T08:00:00Z', location: oldVenue,
      };
      const writes = [];
      await page.route('**/api/v1/events/event-one', route => {
        if (route.request().method() === 'PATCH') {
          const update = route.request().postDataJSON();
          writes.push(update);
          event = { ...event, event_type: update.event_type, venue_changed_at: new Date().toISOString(),
            location: Object.fromEntries(Object.keys(newVenue).map(key => [key, update[key]])) };
        }
        return route.fulfill({ json: event });
      });
      await page.goto('/events/event-one/edit');
      await expect(page.getByLabel('Venue Name')).toHaveValue(oldVenue.location_name);
      for (const [key, value] of Object.entries(newVenue)) {
        await page.locator(`input[name="${key}"]`).fill(String(value));
      }
      await page.getByRole('button', { name: /charity/i }).click();
      const save = page.getByRole('button', { name: 'Save Changes' });
      await save.click();
      await expect(page.getByRole('alert').filter({ hasText: /confirm.*pin/i })).toBeVisible();
      expect(writes).toHaveLength(0);
      const preview = page.getByRole('region', { name: /updated venue preview/i });
      await expect(preview).toContainText('New Delhi');
      await expect(preview).toContainText('Kochi');
      await page.getByRole('button', { name: /confirm map pin/i }).click();
      await save.click();
      await expect(page).toHaveURL(/\/events\/event-one$/);
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({ ...newVenue, event_type: 'CHARITY' });
      await page.reload();
      await expect(page.getByRole('link', { name: /google maps/i })).toHaveAttribute('href', /28\.61,77\.2/);

      await page.route('**/api/v1/users/me', route => route.fulfill({ json: { ...mobileUser, id: 'joined-rider' } }));
      await page.route('**/api/v1/events?**', route => route.fulfill({ json: { data: [], has_more: false } }));
      await page.route('**/api/v1/events/venue-changes', route => route.fulfill({ json: [{ id: event.id, title: event.title, ...newVenue, venue_changed_at: event.venue_changed_at }] }));
      await page.goto('/events');
      const notices = page.getByRole('region', { name: 'Venue changes for your events' });
      await expect(notices).toContainText('New Delhi');
      await notices.getByRole('link', { name: event.title }).click();
      await expect(page.getByText('Venue changed.', { exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: /google maps/i })).toHaveAttribute('href', /28\.61,77\.2/);
    });
  });
}
