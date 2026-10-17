import { test, expect } from '@playwright/test';

test.describe('Ride Creation Flow', () => {
  test.beforeEach(async ({ page }) => {
    // 1. Inject mock auth token to bypass the auth wall
    await page.addInitScript(() => {
      localStorage.setItem('ridersync_token', 'mock-valid-token');
    });
    await page.route('**/api/v1/**', route => route.fulfill({ json: [] }));

    // Mock the backend profile API so AuthContext doesn't log us out
    await page.route('**/api/v1/users/me', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'mock-user-123',
          email: 'test@example.com',
          fullName: 'Test Rider',
          role: 'user'
        })
      });
    });

    // Mock rides API to prevent Vite proxy ECONNREFUSED from slowing down Firefox/WebKit
    await page.route('**/api/v1/rides**', async route => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([])
        });
      } else {
        await route.continue();
      }
    });
  });

  test('User can navigate to create ride and see the form', async ({ page }) => {
    // Navigate directly to the rides dashboard
    await page.goto('/rides');

    await expect(page).toHaveTitle(/RiderSync/);

    // Use the correct button name ("Plan a ride")
    const createRideButton = page.getByRole('button', { name: /plan a ride/i });
    await expect(createRideButton).toBeVisible();
    await createRideButton.click();
    
    // Verify we reach the creation form
    await expect(page.getByText('Create Group Ride')).toBeVisible();
    await expect(page.getByLabel(/Ride Title/i)).toBeVisible();
  });
});
