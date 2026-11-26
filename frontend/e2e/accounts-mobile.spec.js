import { chooseDate } from './fixtures/datePicker';
import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser, mobileListing } from './fixtures/mobile';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, geolocation: { latitude: 9.93, longitude: 76.26 }, permissions: ['geolocation'] });

test('profile edits survive reload and password changes lead to fresh sign-in', async ({ page }) => {
  await installMobileFixtures(page);
  let profile = { ...mobileUser, nationality: 'Indian', blood_group: 'O+', gender: 'Female', date_of_birth: '1999-04-05', address: 'Kochi' };
  let password = 'CurrentPassword123!';
  await page.route('**/api/v1/users/me', async route => {
    if (route.request().method() === 'PATCH') profile = { ...profile, ...route.request().postDataJSON() };
    return route.fulfill({ json: profile });
  });
  await page.route('**/api/v1/users/me/change-password', route => {
    const body = route.request().postDataJSON();
    if (body.current_password !== password) return route.fulfill({ status: 400, json: { message: 'Incorrect current password' } });
    password = body.new_password;
    return route.fulfill({ json: { message: 'Password changed successfully' } });
  });
  await page.route('**/api/v1/auth/logout', route => route.fulfill({ json: {} }));
  await page.route('**/api/v1/auth/login', route => route.fulfill({ json: { access_token: 'new-session', refresh_token: 'new-refresh', user: profile } }));
  await page.goto('/profile');
  await expect(page.getByLabel('Full Name')).toBeEnabled();
  await expect(page.getByLabel('Full Name')).toHaveValue(mobileUser.full_name);
  await page.getByLabel('Full Name').fill('Updated Mobile Rider');
  await page.getByLabel('Phone Number').fill('+919800000001');
  await page.getByLabel('Address', { exact: true }).fill('Updated Kochi Address');
  await page.getByLabel('Date of Birth', { exact: true }).click();
  await page.getByRole('dialog', { name: 'Date of Birth calendar' }).getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('button', { name: 'Save Profile Changes' }).click();
  await expect(page.getByText('Profile updated successfully.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Full Name')).toHaveValue('Updated Mobile Rider');
  await expect(page.getByLabel('Phone Number')).toHaveValue('+919800000001');
  await expect(page.getByLabel('Address', { exact: true })).toHaveValue('Updated Kochi Address');
  await expect(page.getByLabel('Date of Birth', { exact: true })).toContainText('Select a date');
  await page.getByLabel('Current Password').fill('wrong-password');
  await page.getByLabel('New Password', { exact: true }).fill('UpdatedPassword123!');
  await page.getByLabel('Confirm New Password').fill('UpdatedPassword123!');
  await page.getByRole('button', { name: 'Update Password' }).click();
  await expect(page.getByRole('alert')).toHaveText('Incorrect current password');
  await page.getByLabel('Current Password').fill(password);
  await page.getByRole('button', { name: 'Update Password' }).click();
  await expect(page.getByText('Password updated. Sign in with your new password.')).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_token'))).toBe(null);
  await page.getByPlaceholder('Enter your username or email').fill(profile.email);
  await page.getByPlaceholder('Enter your password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Login to RiderSync' }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_token'))).toBe('new-session');
  await page.goto('/profile');
  await expect(page.getByLabel('Full Name')).toHaveValue('Updated Mobile Rider');
});

test('agency profile is reachable, editable, readable and survives reload', async ({ page }) => {
  await installMobileFixtures(page);
  let agency = { id: 'agency-one', name: 'Touring Rentals', contactInfo: 'Pickup desk', address: 'Kochi Depot', licenseNumber: 'TRADE-123', licensingAuthority: 'Transport Office', latitude: 9.123456789, longitude: 76.123456789 };
  await page.route('**/api/v1/rent/agencies/me', route => {
    if (route.request().method() === 'PATCH') agency = { ...agency, ...route.request().postDataJSON() };
    return route.fulfill({ json: agency });
  });
  await page.goto('/rental-owner/dashboard');
  await page.getByRole('link', { name: 'Agency Profile' }).click();
  await expect(page).toHaveURL(/\/rental-owner\/agency$/);
  await expect(page.getByLabel('Agency / Business Name')).toHaveValue('Touring Rentals');
  await page.getByLabel('Agency / Business Name').fill('Apex 24 Rentals');
  await page.getByLabel('Depot Address').fill('New Kochi Depot');
  await chooseDate(page, 'License Valid Until', '2030-12-31');
  await page.getByLabel('Latitude', { exact: true }).fill('9.123456789999');
  await page.getByRole('button', { name: 'Update Agency Details' }).click();
  await expect(page.getByText('Agency profile updated successfully.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Agency / Business Name')).toHaveValue('Apex 24 Rentals');
  await expect(page.getByLabel('Depot Address')).toHaveValue('New Kochi Depot');
  await expect(page.getByLabel('License Valid Until', { exact: true })).toContainText('Dec 31, 2030');
  await expect(page.getByLabel('Latitude', { exact: true })).toHaveValue('9.123456789999');
  expect(await page.getByLabel('Latitude', { exact: true }).evaluate(el => getComputedStyle(el).color)).not.toBe('rgb(255, 255, 255)');
  expect(await page.locator('main').first().evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(391);
});

test('agency discovery opens agency details and an available bike', async ({ page }) => {
  await installMobileFixtures(page);
  await page.route('**/api/v1/rent/agencies/agency-one', route => route.fulfill({ json: { id: 'agency-one', name: 'Touring Rentals', address: 'Kochi Depot', contactInfo: 'Pickup desk' } }));
  await page.route('**/api/v1/rent/agencies/agency-one/bikes?**', route => route.fulfill({ json: [mobileListing] }));
  await page.goto('/rent/agencies');
  await expect(page.getByRole('button', { name: 'Agencies Near Me', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'View agency: Touring Rentals' }).click();
  await expect(page).toHaveURL(/\/rent\/agencies\/agency-one$/);
  await expect(page.getByRole('heading', { name: 'Touring Rentals' })).toBeVisible();
  await expect(page.getByText('Kochi Depot')).toBeVisible();
  await page.getByRole('button', { name: /View bike listing Royal Enfield/ }).click();
  await expect(page).toHaveURL(/\/rent\/bikes\/listing-one$/);
  await expect(page.getByRole('heading', { name: mobileListing.bikeTitle, exact: true })).toBeVisible();
});

test('an existing agency signs in and reaches its dashboard', async ({ page }) => {
  await installMobileFixtures(page);
  await page.addInitScript(() => localStorage.removeItem('ridersync_token'));
  await page.route('**/api/v1/auth/login', route => route.fulfill({ json: { access_token: 'agency-session', refresh_token: 'agency-refresh', user: mobileUser } }));
  await page.goto('/agency/login');
  await expect(page.getByRole('heading', { name: 'Agency Sign In' })).toBeVisible();
  const partnerInfo = page.getByText('B2B Exclusive', { exact: true });
  await expect(partnerInfo).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(partnerInfo).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByPlaceholder('Work Email').fill(mobileUser.email);
  await page.getByPlaceholder('Password', { exact: true }).fill('AgencyPassword123!');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page).toHaveURL(/\/rental-owner\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'Owner Command Center' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Booking finances' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ridersync_token'))).toBe('agency-session');
});

test('logout removes the private profile from another open tab', async ({ page, context }) => {
  const other = await context.newPage();
  await installMobileFixtures(page);
  await installMobileFixtures(other);
  await Promise.all([page.goto('/profile'), other.goto('/profile')]);
  await expect(other.getByLabel('Full Name')).toHaveValue(mobileUser.full_name);
  await page.getByRole('button', { name: /^Account menu,/ }).click();
  await page.getByRole('menuitem', { name: /logout|log out|sign out/i }).click();
  await expect(other.getByLabel('Full Name')).toHaveCount(0);
  await expect.poll(() => other.evaluate(() => localStorage.getItem('ridersync_token'))).toBe(null);
});

for (const change of ['replace','remove']) {
  test(`a legacy tab can ${change} a session without exposing the previous profile`, async ({page,context}) => {
    const other = await context.newPage();
    await installMobileFixtures(page);
    await installMobileFixtures(other);
    await other.route('**/api/v1/users/me',route => route.fulfill({json:
      route.request().headers().authorization==='Bearer alternate-token'
        ? {...mobileUser,id:'next',full_name:'Other rider',fullName:'Other rider'}
        : mobileUser}));
    await Promise.all([page.goto('/profile'),other.goto('/profile')]);
    await expect(other.getByLabel('Full Name')).toHaveValue(mobileUser.full_name);
    await page.evaluate(change => {
      if (change==='replace') {
        localStorage.setItem('ridersync_token','alternate-token');
        localStorage.setItem('ridersync_refresh_token','alternate-refresh');
      } else {
        localStorage.removeItem('ridersync_token');
        localStorage.removeItem('ridersync_refresh_token');
      }
    },change);
    if (change==='replace') await expect(other.getByLabel('Full Name')).toHaveValue('Other rider');
    else await expect(other.getByLabel('Full Name')).toHaveCount(0);
  });
}
