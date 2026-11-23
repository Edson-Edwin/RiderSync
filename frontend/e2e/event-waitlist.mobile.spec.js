import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileEvent } from './fixtures/mobile';

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
  test(`waitlist survives refresh at ${viewport.width}px and distinguishes a confirmed place`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await installMobileFixtures(page);
    let rsvpStatus = '';
    let writes = 0;
    const event = {
      ...mobileEvent, creator_id: 'organizer', visibility: 'PUBLIC', start_at: '2099-01-15T09:00:00Z',
      location: { latitude: 9.93, longitude: 76.26, location_name: 'Riders Cafe' },
      capacity: 1, attendee_count: 1, registration_open: true, waitlist_available: true,
    };
    await page.route('**/api/v1/events/event-one', route => route.fulfill({
      json: { ...event, rsvp_status: rsvpStatus, is_joined: rsvpStatus === 'GOING' },
    }));
    await page.route('**/api/v1/events/event-one/rsvp', route => {
      writes++;
      if (route.request().method() === 'DELETE') {
        rsvpStatus = 'CANCELLED';
        return route.fulfill({ json: { message: 'RSVP cancelled' } });
      }
      rsvpStatus = 'WAITLISTED';
      return route.fulfill({ json: { status: rsvpStatus } });
    });

    await page.goto('/events/event-one');
    await page.getByRole('button', { name: 'Join waitlist', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Leave waitlist' })).toBeEnabled();
    expect(writes).toBe(1);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Leave waitlist' })).toBeEnabled();
    await expect(page.getByText('You are on the waitlist.', { exact: false })).toBeVisible();
    expect(writes).toBe(1);

    await page.getByRole('button', { name: 'Leave waitlist' }).click();
    await expect(page.getByText('Your registration was cancelled.')).toBeVisible();
    expect(writes).toBe(2);
    await page.getByRole('button', { name: 'Join waitlist', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Leave waitlist' })).toBeEnabled();
    rsvpStatus = 'GOING';
    await page.reload();
    await expect(page.getByText('Your place is confirmed.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Leave waitlist' })).toHaveCount(0);
    expect(writes).toBe(3);
  });
}
