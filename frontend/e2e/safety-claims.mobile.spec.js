import { test, expect } from './fixtures/test';
import { installMobileFixtures } from './fixtures/mobile';

const safetyLimits = 'RiderSync does not detect crashes or automatically notify contacts or emergency services. Saving a contact does not send an alert.';

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
  test.describe(`manual safety tools at ${viewport.width}px`, () => {
    test.use({ viewport, reducedMotion: 'reduce' });

    test('ride shortcut and contact creation describe manual actions without promising alerts', async ({ page }, testInfo) => {
      await installMobileFixtures(page);
      let contacts = [];
      const contactWrites = [];
      await page.route('**/api/v1/users/me/emergency-contacts', async route => {
        if (route.request().method() === 'POST') {
          const payload = route.request().postDataJSON();
          contactWrites.push(payload);
          contacts = [{ id: 'trusted-friend', ...payload }];
          return route.fulfill({ status: 201, json: contacts[0] });
        }
        return route.fulfill({ json: contacts });
      });

      await page.goto('/rides');
      await page.getByRole('button', { name: 'Safety contacts Save contacts and call them manually' }).click();
      await expect(page).toHaveURL(/\/contacts$/);
      const manualSafetyNotice = page.locator('p').filter({ hasText: safetyLimits });
      await expect(manualSafetyNotice).toBeVisible();
      await expect(manualSafetyNotice.getByRole('link', { name: 'Request help from safety contacts' })).toHaveAttribute('href', '/sos');
      await expect(page.getByText(/phone number for quick access to manual calling/)).toBeVisible();
      await expect(page.getByText(/notified instantly during automated SOS|real-time SOS safety alerts/)).toHaveCount(0);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await expect(page.getByRole('heading', { name: /EMERGENCY SAFETY CONTACTS/ })).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath('contacts-empty.png'), fullPage: true, animations: 'disabled' });

      await page.getByRole('button', { name: 'Add Emergency Contact Now', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Emergency contact details' });
      await dialog.getByPlaceholder('e.g. Jane Doe').fill('Jamie Rider');
      await dialog.getByPlaceholder('e.g. Spouse / Parent / Friend').fill('Friend');
      const phoneField = dialog.locator('input[type="tel"]');
      await phoneField.fill('not-a-phone');
      await dialog.getByRole('button', { name: /Save Safety Contact/ }).click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByPlaceholder('e.g. Jane Doe')).toHaveValue('Jamie Rider');
      await expect(dialog.getByPlaceholder('e.g. Spouse / Parent / Friend')).toHaveValue('Friend');
      await expect(phoneField).toHaveValue('not-a-phone');
      expect(contactWrites).toHaveLength(0);
      await phoneField.fill('098765 43210');
      await dialog.getByRole('button', { name: /Save Safety Contact/ }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('link', { name: '+919876543210', exact: true })).toHaveAttribute('href', 'tel:+919876543210');
      await expect(manualSafetyNotice).toBeVisible();
      expect(contactWrites).toEqual([{ name: 'Jamie Rider', relationship: 'Friend', phone_number: '+919876543210' }]);
      await page.reload();
      await expect(page.getByRole('link', { name: '+919876543210', exact: true })).toBeVisible();
      await expect(manualSafetyNotice).toBeVisible();
      expect(await page.locator('body').evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await expect(page.getByRole('heading', { name: /EMERGENCY SAFETY CONTACTS/ })).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath('contacts-saved.png'), fullPage: true, animations: 'disabled' });

      await page.getByRole('button', { name: 'Add Emergency Contact', exact: true }).click();
      await dialog.getByPlaceholder('e.g. Jane Doe').fill('Same friend');
      await dialog.getByPlaceholder('e.g. Spouse / Parent / Friend').fill('Family');
      await phoneField.fill('+91 98765-43210');
      await dialog.getByRole('button', { name: /Save Safety Contact/ }).click();
      await expect(dialog.getByText(/already|duplicate/i)).toBeVisible();
      expect(contactWrites).toHaveLength(1);
      await page.goto('/location-sharing');
      await expect(page.getByText(/“Need help” is a ride-group status/)).toBeVisible();
      await expect(page.getByText(/It does not contact emergency services/)).toBeVisible();
    });
  });
}

test.describe('SOS keyboard review at 320px', () => {
  test.use({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  test('a rider can review and return with large text', async ({ page }) => {
    await installMobileFixtures(page);
    await page.route('**/api/v1/users/me/sos', route => route.fulfill({ contentType: 'application/json', body: 'null' }));
    await page.goto('/sos');
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const contact = page.getByRole('checkbox', { name: /Emergency Contact/ });
    await contact.focus();
    await contact.press('Space');
    await expect(contact).toBeChecked();
    const review = page.getByRole('button', { name: 'Review help request' });
    await review.focus();
    await review.press('Enter');
    await expect(page.getByRole('heading', { name: 'Confirm your help request' })).toBeFocused();
    expect(await page.locator('.sos-page').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const back = page.getByRole('button', { name: 'Back to contacts' });
    await back.focus();
    await back.press('Enter');
    await expect(page.getByRole('heading', { name: 'Choose safety contacts' })).toBeFocused();
  });
});
