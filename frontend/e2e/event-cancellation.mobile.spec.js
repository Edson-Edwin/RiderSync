import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileEvent } from './fixtures/mobile';

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
  for (const signedIn of [false, true]) {
    test(`cancelled event shows the correct state at ${viewport.width}px (${signedIn ? 'rider' : 'guest'})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      if (signedIn) await installMobileFixtures(page);
      await page.route('**/api/v1/events/event-one', route => route.fulfill({ json: {
        ...mobileEvent,
        creator_id: 'organizer', status: 'CANCELLED', visibility: 'PUBLIC',
        start_at: '2099-01-15T09:00:00Z', registration_open: true,
        rsvp_status: signedIn ? 'GOING' : '',
        location: { latitude: 9.93, longitude: 76.26, location_name: 'Riders Cafe' },
      } }));

      await page.goto('/events/event-one');
      await expect(page.getByRole('heading', { name: 'Event cancelled' })).toBeInViewport();
      await expect(page.getByRole('button', { name: /join event|join waitlist|sign in to join/i })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'View on Google Maps', exact: false })).toHaveCount(0);
      await expect(page.getByText('You previously had a confirmed place.')).toHaveCount(signedIn ? 1 : 0);
    });
  }
}
