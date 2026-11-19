import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

test('a club leader offers an active ride to a friend who accepts on another phone', async ({ page, browser, baseURL }) => {
  const helper = { ...mobileUser, id: 'friend', full_name: 'Kiran', fullName: 'Kiran', role: 'ROLE_USER' };
  const friend = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let owner = mobileUser.id;
  let revision = 0;
  let offers = [];
  const history = [];
  const snapshot = () => ({ owner_id: owner, revision, offers, history,
    roles: Object.fromEntries([mobileUser.id, helper.id].map(id => [id, id === owner ? 'OWNER' : 'RIDER'])),
  });
  async function install(client, viewer) {
    await installMobileFixtures(client);
    await client.routeWebSocket('**/ws/tracking?**', () => {});
    await client.route('**/api/v1/users/me', route => route.fulfill({ json: viewer }));
    await client.route('**/api/v1/rides/ride-one', route => route.fulfill({ json: { ...mobileRide, privacy: 'PRIVATE', status: 'ACTIVE', creator_id: owner } }));
    await client.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({ json: [mobileUser, helper].map(user => ({
      user_id: user.id, status: 'ACCEPTED', role: user.id === owner ? 'LEADER' : 'RIDER', full_name: user.full_name,
    })) }));
    await client.route('**/api/v1/rides/ride-one/leadership', route => route.fulfill({ json: snapshot() }));
    await client.route('**/api/v1/rides/ride-one/leadership/offers', route => {
      expect(viewer.id).toBe(owner);
      expect(route.request().postDataJSON()).toEqual({ user_id: helper.id, role: 'OWNER', revision });
      offers = [{ id: 'offer', user_id: helper.id, role: 'OWNER' }];
      history.push({ ...offers[0], id: 'offered', actor_id: viewer.id, action: 'OFFERED' });
      revision += 1;
      return route.fulfill({ json: snapshot() });
    });
    await client.route('**/api/v1/rides/ride-one/leadership/offers/offer/accept', route => {
      expect(viewer.id).toBe(helper.id);
      expect(route.request().postDataJSON()).toEqual({ revision });
      owner = viewer.id; revision += 1;
      history.push({ ...offers[0], id: 'accepted', actor_id: viewer.id, action: 'ACCEPTED' });
      offers = [];
      return route.fulfill({ json: snapshot() });
    });
    await client.goto(new URL('/rides/ride-one', baseURL).href);
    await client.getByRole('button', { name: 'Expand sheet' }).click();
    return client.getByRole('region', { name: 'Ride leadership' });
  }
  try {
    const management = await install(page, mobileUser);
    await management.getByLabel('Accepted rider').selectOption(helper.id);
    await management.getByLabel('Offer role').selectOption('OWNER');
    await management.getByRole('button', { name: 'Offer ownership' }).click();
    let dialog = page.getByRole('dialog', { name: 'Offer ownership' });
    await expect(dialog).toContainText('You remain the owner until Kiran accepts');
    await dialog.getByRole('button', { name: 'Offer ownership' }).click();
    await expect(management.getByRole('button', { name: 'Cancel offer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete Ride' })).toBeVisible();

    const incoming = await install(friend, helper);
    await expect(incoming.getByLabel('Accepted rider')).toHaveCount(0);
    await incoming.getByRole('button', { name: 'Accept offer' }).click();
    dialog = friend.getByRole('dialog', { name: 'Accept offer' });
    await expect(dialog).toContainText('current owner will become a rider');
    await dialog.getByRole('button', { name: 'Accept offer' }).click();
    await expect(incoming.getByLabel('Accepted rider')).toBeVisible();
    await expect(incoming.getByText('Kiran · accepted · Owner · Kiran')).toBeVisible();
    await expect(friend.getByRole('button', { name: 'Delete Ride' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete Ride' })).toHaveCount(0, { timeout: 12000 });
    await expect(management.getByRole('button', { name: 'End ride' })).toHaveCount(0);
  } finally { await friend.close(); }
});
