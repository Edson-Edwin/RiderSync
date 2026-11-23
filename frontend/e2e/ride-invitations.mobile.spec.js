import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('announces pending invitations at entry and focuses above a long ride feed', async ({ page }) => {
  await installMobileFixtures(page);
  const feed = Array.from({ length: 24 }, (_, index) => ({
    ...mobileRide, id: 'feed-' + index, title: 'Ride feed entry ' + (index + 1),
  }));
  await page.route('**/api/v1/rides?**', route => route.fulfill({ json: feed }));

  const upcoming = [
    { id: 'one', ride_id: 'coast', ride_title: 'Coastal breakfast ride', status: 'INVITED', inviter_name: 'Anita',
      scheduled_at: '2027-01-15T09:00:00+05:30', departure_mode: 'SCHEDULED', meeting_summary: 'Meeting details become available after joining.' },
    { id: 'two', ride_id: 'hills', ride_title: 'A loop through the hills', status: 'INVITED', inviter_name: 'Neha' },
  ];
  let invites = upcoming.slice(0, 1);
  let releaseFirst;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  await page.route('**/api/v1/rides/invitations/me', async route => {
    await first;
    return route.fulfill({ json: invites });
  });
  await page.route(`**/api/v1/rides/coast/participants/${mobileUser.id}/reject`, route => {
    invites = invites.filter(item => item.id !== 'one');
    return route.fulfill({ json: { status: 'DECLINED' } });
  });

  await page.route(`**/api/v1/rides/hills/participants/${mobileUser.id}/accept`, route => {
    invites = invites.filter(item => item.id !== 'two');
    return route.fulfill({ json: { status: 'ACCEPTED' } });
  });

  await page.goto('/rides');
  const badge = page.getByRole('button', { name: /Invites & requests/ });
  await expect(badge).toHaveAccessibleName('Invites & requests (Loading…)');
  releaseFirst();
  await expect(badge).toHaveAccessibleName('Invites & requests (1)');
  await expect(page.getByRole('status').filter({ hasText: 'One pending ride invitation.' })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Ride feed entry 24', exact: true })).toBeAttached();

  invites = upcoming;
  await badge.focus();
  await page.keyboard.press('Enter');
  const heading = page.getByRole('heading', { name: 'Invitations and join requests' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Ride feed entry 24', exact: true })).toHaveCount(0);
  await expect(badge).toHaveAccessibleName('Invites & requests (2)', { timeout: 7000 });
  await expect(page.getByText('Invited by Anita')).toBeVisible();
  await expect(page.getByText('Meeting details become available after joining.')).toBeVisible();
  await page.getByRole('button', { name: 'Decline Coastal breakfast ride' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Ride invitation declined.' })).toBeFocused();
  await expect(badge).toHaveAccessibleName('Invites & requests (1)');
  await page.getByRole('button', { name: 'Accept A loop through the hills' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Ride invitation accepted.' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'View ride' })).toBeVisible();
  await expect(badge).toHaveAccessibleName('Invites & requests (0)');
  await expect(page).toHaveURL(/\/rides$/);
  await page.getByRole('button', { name: 'Back to dashboard' }).click();
  await expect(badge).toBeFocused();
});
