import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide } from './fixtures/mobile';

test('publishes an older draft first and only invites individually chosen valid riders', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installMobileFixtures(page);
  const title = 'Private breakfast ride';
  const id = 'published-ride';
  const draft = {
    title, privacy: 'PRIVATE', step: 1, departure_mode: 'IMMEDIATE', send_invites: true,
    waypoints: [
      { id: 'start', name: 'Public cafe', latitude: 9.95, longitude: 76.30 },
      { id: 'finish', name: 'Breakfast stop', latitude: 10.10, longitude: 76.35 },
    ],
  };
  let saved = { revision: 4, draft };
  let published = null;
  const creations = [];
  const attempts = [];
  const invitees = new Set();
  await page.route('**/api/v1/rides/me/draft', route => {
    if (route.request().method() === 'PUT') {
      saved = { revision: saved.revision + 1, draft: route.request().postDataJSON().draft };
    }
    return route.fulfill({ json: saved });
  });
  await page.route(/\/api\/v1\/rides(?:\?.*)?$/, route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON();
    creations.push(body);
    published = { ...mobileRide, ...body, id, status: 'PLANNED' };
    return route.fulfill({ status: 201, json: published });
  });
  await page.route(`**/api/v1/rides/${id}`, route => route.fulfill({ json: published }));
  await page.route(`**/api/v1/rides/${id}/invite`, route => {
    const { invitee_email: email } = route.request().postDataJSON();
    attempts.push(email);
    if (invitees.has(email)) return route.fulfill({ status: 409, json: { message: 'User is already invited or a member' } });
    invitees.add(email);
    return route.fulfill({ json: { status: 'INVITED' } });
  });

  await page.goto('/rides?draft=1');
  await expect(page.getByLabel('Ride Title')).toHaveValue(title);
  await expect(page.getByLabel('Send invitations on creation')).toHaveCount(0);
  await page.getByRole('button', { name: 'Next: Route Details' }).click();
  await page.getByRole('button', { name: 'Next: Review Ride' }).click();
  const review = page.getByRole('dialog', { name: 'Review your ride' });
  await expect(review).toContainText('After publishing, choose Invite friends');
  await review.getByRole('button', { name: 'Publish Ride' }).click();
  const sheet = page.getByRole('dialog', { name: title, exact: true });
  await expect(sheet.getByText('Ride published.')).toBeVisible();
  expect(creations).toHaveLength(1);
  expect(creations[0]).not.toHaveProperty('send_invites');
  expect(attempts).toEqual([]);

  const next = sheet.getByRole('button', { name: 'Invite friends' });
  const invite = page.getByRole('dialog', { name: 'Invite Rider' });
  await next.click();
  await invite.getByLabel('Rider email').fill('not-an-email');
  await invite.getByRole('button', { name: 'Send Invite' }).click();
  expect(attempts).toEqual([]);
  await invite.getByLabel('Rider email').fill('anita@example.com');
  await invite.getByRole('button', { name: 'Send Invite' }).click();
  await expect(sheet.getByText(/Invitation added for anita@example.com/)).toBeVisible();

  await next.click();
  await invite.getByLabel('Rider email').fill('anita@example.com');
  await invite.getByRole('button', { name: 'Send Invite' }).click();
  await expect(invite.getByRole('alert')).toHaveText('User is already invited or a member');
  await expect(invite.getByLabel('Rider email')).toHaveValue('anita@example.com');

  await invite.getByLabel('Rider email').fill('neha@example.com');
  await invite.getByRole('button', { name: 'Send Invite' }).click();
  await expect(sheet.getByText(/Invitation added for neha@example.com/)).toBeVisible();
  expect([...invitees]).toEqual(['anita@example.com', 'neha@example.com']);
  expect(creations).toHaveLength(1);
});
