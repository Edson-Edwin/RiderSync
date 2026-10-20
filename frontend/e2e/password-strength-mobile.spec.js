import { test, expect } from './fixtures/test';
import { installMobileFixtures } from './fixtures/mobile';

async function guest(page) {
  await installMobileFixtures(page);
  await page.addInitScript(() => localStorage.removeItem('ridersync_token'));
}

test('registration shows live strength feedback and accepts existing server policy', async ({ page }) => {
  // This desktop flow includes the animated globe and a complete registration.
  // Keep individual assertions bounded while allowing the full interaction path.
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1280, height: 900 }); await guest(page);
  const registrations = [];
  await page.route('**/api/v1/auth/register', route => { registrations.push(route.request().postDataJSON()); return route.fulfill({ json: { message: 'OTP queued' } }); });
  await page.goto('/'); await page.getByRole('button', { name: 'Start riding', exact: true }).click();
  await expect(page.getByRole('meter')).toHaveCount(0);
  await page.getByText('Register Now', { exact: true }).click();
  const password = page.getByLabel('Password', { exact: true });
  await page.getByPlaceholder('Enter your full name').fill('Test Rider');
  await page.getByPlaceholder('Enter your email address').fill('rider@example.com');
  await password.fill('abc');
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuetext', 'Too short');
  await page.getByRole('button', { name: 'Create Rider Account' }).click(); expect(registrations).toHaveLength(0);
  await password.fill('LongerPassword12!');
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuenow', '4');
  const reveal = page.getByRole('button', { name: 'Show password', exact: true });
  await reveal.focus(); await expect(reveal).toBeFocused(); await page.keyboard.press('Space');
  await expect(password).toHaveAttribute('type', 'text'); await expect(reveal).toHaveAttribute('aria-pressed', 'true');
  await expect(reveal).toBeFocused();
  await page.keyboard.press('Space'); await expect(password).toHaveAttribute('type', 'password');
  await page.screenshot({ path: test.info().outputPath('password-strength-desktop.png') });
  await password.fill('simple');
  await page.getByRole('button', { name: 'Create Rider Account' }).click();
  await expect(page.getByPlaceholder('------')).toBeVisible(); expect(registrations[0].password).toBe('simple');
});

for (const reducedMotion of ['no-preference', 'reduce']) {
  test(`phone password field handles Unicode limits and reduced motion: ${reducedMotion}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 }); await page.emulateMedia({ reducedMotion });
    await installMobileFixtures(page); let writes = 0;
    await page.route('**/api/v1/users/me/change-password', route => { writes++; return route.fulfill({ status: 400, json: { message: 'Incorrect current password' } }); });
    await page.goto('/profile');
    const password = page.getByLabel('New Password', { exact: true });
    await page.getByLabel('Current Password').fill('current123');
    await password.fill('é'.repeat(37)); await page.getByLabel('Confirm New Password').fill('é'.repeat(37));
    await expect(password).toHaveAttribute('aria-invalid', 'true');
    await page.getByRole('button', { name: 'Update Password' }).click(); expect(writes).toBe(0);
    await password.fill('LongerPassword12!'); await page.getByLabel('Confirm New Password').fill('LongerPassword12!');
    await expect(page.getByRole('meter')).toHaveAttribute('aria-valuetext', 'Strong');
    await password.scrollIntoViewIfNeeded();
    const reveal = page.getByRole('button', { name: 'Show password' });
    const box = await reveal.boundingBox(); expect(Math.round(box.width)).toBeGreaterThanOrEqual(44); expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
    await reveal.click(); await expect(password).toHaveAttribute('type', 'text');
    expect(await password.evaluate(el => getComputedStyle(el).fontSize)).toBe('16px');
    if (reducedMotion === 'reduce') expect(await password.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
    expect(await page.locator('main').first().evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`password-strength-phone-${reducedMotion}.png`) });
    await page.getByRole('button', { name: 'Update Password' }).click();
    await expect(page.getByRole('alert')).toHaveText('Incorrect current password'); expect(writes).toBe(1);
    await expect(page.getByLabel('Current Password')).toHaveAttribute('type', 'password');
    await expect(page.getByLabel('Confirm New Password')).toHaveAttribute('type', 'password');
  });
}

test('password reset has the shared field and sends the chosen password', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await guest(page);
  await page.route('**/api/v1/auth/password-reset-request', route => route.fulfill({ json: { message: 'Token sent', reset_token: 'test-reset-token' } }));
  const resets = [];
  await page.route('**/api/v1/auth/password-reset-confirm', route => { resets.push(route.request().postDataJSON()); return route.fulfill({ json: { message: 'Password reset completed' } }); });
  await page.goto('/'); await page.getByRole('button', { name: 'Start riding', exact: true }).click();
  await page.getByRole('button', { name: 'Forgot Password?' }).click();
  await page.getByPlaceholder('Enter your email', { exact: true }).fill('rider@example.com');
  await page.getByRole('button', { name: 'Send Reset Token' }).click();
  await page.getByLabel('New Password', { exact: true }).fill('NewPassword123!');
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuetext', 'Strong');
  await page.getByRole('button', { name: 'Confirm Reset', exact: true }).click();
  await expect(page.getByText('Password reset completed')).toBeVisible();
  expect(resets[0]).toMatchObject({ token: 'test-reset-token', new_password: 'NewPassword123!' });
});

test('agency registration uses the shared field while sign-in stays plain', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await guest(page);
  const registrations = [];
  await page.route('**/api/v1/auth/register', route => { registrations.push(route.request().postDataJSON()); return route.fulfill({ json: { message: 'Agency OTP queued' } }); });
  await page.goto('/rental-owner/auth'); await expect(page.getByRole('meter')).toHaveCount(0);
  await page.getByRole('button', { name: "Don't have an agency account? Register" }).click();
  await page.getByPlaceholder('Agency Name').fill('Touring Rentals'); await page.getByPlaceholder('Mobile Number').fill('+919876543210');
  await page.getByPlaceholder('Work Email').fill('agency@example.com'); await page.getByPlaceholder('Password', { exact: true }).fill('AgencyPassword12!');
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuetext', 'Strong');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('Agency OTP queued')).toBeVisible(); expect(registrations[0].password).toBe('AgencyPassword12!');
});

test('admin-created users use the same field and byte validation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 }); await installMobileFixtures(page);
  const users = [];
  await page.route('**/api/v1/admin/users', route => {
    if (route.request().method() === 'POST') { users.push(route.request().postDataJSON()); return route.fulfill({ json: { id: 'new-user' } }); }
    return route.fallback();
  });
  await page.goto('/admin'); await page.getByRole('button', { name: 'User Management', exact: true }).click();
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  const form = page.locator('form').filter({ has: page.getByLabel('Initial Password') });
  await form.locator('input[type=email]').fill('new@example.com');
  const password = page.getByLabel('Initial Password');
  await password.fill('😀'.repeat(19)); await form.getByRole('button', { name: 'Create Account' }).click(); expect(users).toHaveLength(0);
  await password.fill('InitialPassword12!'); await form.getByRole('button', { name: 'Create Account' }).click();
  await expect(form).toHaveCount(0); expect(users[0].password).toBe('InitialPassword12!');
});
