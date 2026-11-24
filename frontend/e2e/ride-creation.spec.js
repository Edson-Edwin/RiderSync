import { test, expect } from './fixtures/test';
import { installMobileFixtures } from './fixtures/mobile';

test('a rider can open a new ride from the dashboard', async ({ page }) => {
  await installMobileFixtures(page);
  await page.goto('/rides');
  await expect(page).toHaveTitle(/RiderSync/);
  await page.getByRole('button', { name: 'Plan a ride', exact: true }).click();
  await expect(page.getByText('Create Group Ride', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Ride Title')).toBeVisible();
});
