import { test, expect } from "./fixtures/test";
import { installMobileFixtures, mobileUser } from "./fixtures/mobile";
import { readFile } from "node:fs/promises";
import { installMockGps } from "./fixtures/gps";
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  geolocation: { latitude: 9.93, longitude: 76.26, accuracy: 10 },
  permissions: ["geolocation"],
});
const original = () => ({
  id: "ride-one",
  title: "Coastal group ride",
  creator_id: mobileUser.id,
  updated_at: "2026-10-19T00:00:00Z",
  waypoints: [
    {
      sequence_order: 0,
      latitude: 9.9305,
      longitude: 76.26,
      location_name: "Ride start",
    },
    {
      sequence_order: 1,
      latitude: 9.931,
      longitude: 76.26,
      location_name: "Checkpoint",
    },
    {
      sequence_order: 2,
      latitude: 9.932,
      longitude: 76.26,
      location_name: "Destination",
    },
  ],
});
async function install(page, { leader = true } = {}) {
  await installMobileFixtures(page);
  const state = { ride: original(), routes: [], statuses: [], saved: null };
  if (!leader) state.ride.creator_id = "someone-else";
  await page.route("**/api/v1/rides/ride-one", async (route) => {
    if (route.request().method() === "PUT") {
      state.saved = route.request().postDataJSON();
      state.ride = {
        ...state.ride,
        ...state.saved,
        updated_at: "2026-10-19T01:00:00Z",
      };
    }
    return route.fulfill({ json: state.ride });
  });
  await page.route("**/api/v1/rides/ride-one/participants", (r) =>
    r.fulfill({
      json: [
        {
          user_id: mobileUser.id,
          full_name: mobileUser.full_name,
          status: "ACCEPTED",
          role: leader ? "LEADER" : "RIDER",
        },
      ],
    }),
  );
  await page.route("**/api/v1/rides/ride-one/updates", (r) =>
    r.fulfill({ json: { updates: [] } }),
  );
  await page.route("**/api/v1/routing/calculate-route", (r) => {
    const points = r.request().postDataJSON().waypoints;
    state.routes.push(points);
    return r.fulfill({
      json: {
        geometry: {
          type: "LineString",
          coordinates: points.map((p) => [p.longitude, p.latitude]),
        },
        distance_meters: 222,
        duration_seconds: 180,
        eta_formatted: "3 min",
        instructions: points
          .slice(1)
          .map((p, i) => ({
            text: `Continue to stop ${i + 1}`,
            interval: [i, i + 1],
            duration_seconds: 60,
          })),
      },
    });
  });
  await page.route("**/api/v1/ws/clock", (r) =>
    r.fulfill({ json: { server_time: new Date().toISOString() } }),
  );
  await page.route("**/api/v1/ws/broadcast", (r) =>
    r.fulfill({ json: { status: "broadcasted" } }),
  );
  await page.route("**/api/v1/ws/locations?**", (r) => r.fulfill({ json: [] }));
  await page.route("**/ws/tracking?**", (r) => r.abort());
  await page.route("**/api/v1/rides/ride-one/statuses**", (r) => {
    if (r.request().method() === "PUT")
      state.statuses = [
        {
          user_id: mobileUser.id,
          status: r.request().postDataJSON().status,
          updated_at: new Date().toISOString(),
        },
      ];
    return r.fulfill({ json: state.statuses });
  });
  return state;
}

async function startReviewedNavigation(page) {
  await page.getByRole('button', { name: 'START RIDE NAVIGATION' }).click();
  const review = page.getByRole('dialog', { name: 'Review the briefing before directions' });
  await expect(review.getByRole('list', { name: 'Route in order' }).getByRole('listitem'))
    .toHaveText(['Ride start', 'Checkpoint', 'Destination']);
  await review.getByRole('button', { name: 'Continue to directions' }).click();
  await expect(review).toBeHidden();
}

test('rider profile avatars retain a grey last location after reconnect and explicit stop removes it', async ({ page }, testInfo) => {
  const state = await install(page);
  state.ride.status = 'ACTIVE';
  const friend = { user_id: 'friend', full_name: 'Coastal Friend', status: 'ACCEPTED', avatar_url: '/assets/avatars/friend.webp' };
  await page.route('**/api/v1/rides/ride-one/participants', r => r.fulfill({ json: [{ user_id: mobileUser.id, status: 'ACCEPTED' }, friend] }));
  // Use a tiny local raster response; no external image provider is required.
  const avatar = await readFile(new URL('../src/assets/avatars/blue.webp',import.meta.url));
  await page.route('**/assets/avatars/friend.webp', r => r.fulfill({ contentType: 'image/webp', body: avatar }));
  let location = { ride_id: 'ride-one', user_id: 'friend', latitude: 9.9301, longitude: 76.2601,
    timestamp: new Date(Date.now() - 180000).toISOString(), age_seconds: 180,
    sharing_remaining_seconds: 600, offline: true, accuracy: 12 };
  await page.route('**/api/v1/ws/locations?**', r => r.fulfill({ json: location ? [location] : [] }));
  await page.goto('/maps/ride-one');
  const marker = page.locator('.gmaps-rider-wrapper[data-rider-id="friend"]');
  await expect(marker).toHaveClass(/is-offline/);
  await expect(marker.locator('img')).toHaveAttribute('src', /friend.webp/);
  await expect(page.getByRole('button', { name: '1 rider offline · Show last locations' })).toBeVisible();
  await page.getByRole('button', { name: '1 rider offline · Show last locations' }).click();
  await expect(marker.locator('.gmaps-rider-dot')).toHaveCSS('filter','grayscale(1)');
  await marker.focus(); await marker.press('Enter');
  await expect(page.getByText('Offline · last known location', { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('last-known-avatar-mobile.png') });
  await page.reload();
  await expect(marker).toHaveClass(/is-offline/);
  location = { ...location, offline: false, age_seconds: 0, timestamp: new Date().toISOString() };
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(marker).not.toHaveClass(/is-offline/, { timeout: 15000 });
  location = null;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(marker).toHaveCount(0, { timeout: 15000 });
});
test("navigation starts at current GPS, follows ordered ride stops, and advances remaining distance", async ({
  page,
  context,
}) => {
  const state = await install(page);
  await installMockGps(context, { latitude: 9.93, longitude: 76.26 });
  await page.goto("/maps/ride-one");
  await startReviewedNavigation(page);
  await expect(
    page.getByText("Continue to stop 1", { exact: true }),
  ).toBeVisible();
  expect(state.routes.at(-1)).toEqual([
    { latitude: 9.93, longitude: 76.26 },
    ...state.ride.waypoints.map((w) => ({
      latitude: w.latitude,
      longitude: w.longitude,
    })),
  ]);
  const initial = await page.getByText(/m remaining$/).textContent();
  await page.evaluate(point => window.setTestGpsPosition(point), { latitude: 9.9305, longitude: 76.26 });
  await expect(
    page.getByText("Continue to stop 2", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/m remaining$/)).not.toHaveText(initial);
  await page.evaluate(point => window.setTestGpsPosition(point), { latitude: 9.931, longitude: 76.26 });
  await expect(
    page.getByText("Continue to stop 3", { exact: true }),
  ).toBeVisible();
});
test('an owner can change ride visibility in either direction and route-only edits preserve it', async ({ page }) => {
  const state = await install(page);
  state.ride.privacy = 'PUBLIC';
  await page.goto('/maps/ride-one');
  const edit = page.getByRole('button', { name: 'Edit shared ride route' });
  const saveVisibility = page.getByRole('button', { name: 'Save visibility and route' });
  for (const target of ['PRIVATE', 'PUBLIC']) {
    await edit.click();
    await expect(page.getByLabel('Visibility')).toHaveValue(state.ride.privacy);
    await page.getByLabel('Visibility').selectOption(target);
    await saveVisibility.click();
    await expect.poll(() => state.saved?.privacy).toBe(target);
    await expect(edit).toBeVisible();
    await page.reload();
  }
  await edit.click();
  await page.getByLabel('Visibility').selectOption('PRIVATE');
  await page.getByRole('button', { name: 'Cancel edits' }).click();
  await edit.click();
  await expect(page.getByLabel('Visibility')).toHaveValue('PUBLIC');
  await page.getByRole('button', { name: 'Publish route to all riders' }).click();
  await expect(page.getByText('Route saved.', { exact: true })).toBeVisible();
  expect(state.saved).not.toHaveProperty('privacy');
  expect(state.ride.privacy).toBe('PUBLIC');
});

test('the shared-route editor updates one repeated stop plan and preserves the other', async ({ page }) => {
  const state = await install(page);
  const [start, stop, end] = state.ride.waypoints;
  state.ride.waypoints = [start, { ...stop, id: 'first', stop_plan: { kind: 'FUEL', dwell_minutes: 10 } },
    { ...stop, id: 'repeat', sequence_order: 2, stop_plan: { kind: 'MEAL', dwell_minutes: 30 } }, { ...end, sequence_order: 3 }];
  await page.goto('/maps/ride-one');
  await page.getByRole('button', { name: 'Edit shared ride route' }).click();
  await page.getByRole('button', { name: 'Plan checkpoint 2' }).click();
  await page.getByLabel('Planned stop time (minutes)').fill('45');
  await page.getByLabel('Facilities').fill('Drinking water');
  await page.getByRole('button', { name: 'Publish route to all riders' }).click();
  await expect(page.getByText('Route saved.', { exact: true })).toBeVisible();
  expect(state.saved.waypoints[1]).toMatchObject({ id: 'first', stop_plan: { kind: 'FUEL', dwell_minutes: 10 } });
  expect(state.saved.waypoints[2]).toMatchObject({ id: 'repeat', stop_plan: { kind: 'MEAL', dwell_minutes: 45, facilities: 'Drinking water' } });
  await expect(page.getByText('Meal · 45 min · Drinking water', { exact: true })).toBeVisible();
});

test('a co-leader publishes route-only changes and loses edit access after revocation', async ({ page }) => {
  const state = await install(page, { leader: false });
  let role = 'CO_LEADER';
  await page.route('**/api/v1/rides/ride-one/participants', route => route.fulfill({
    json: [{ user_id: mobileUser.id, full_name: mobileUser.full_name, status: 'ACCEPTED', role }],
  }));
  await page.goto('/maps/ride-one');
  const edit = page.getByRole('button', { name: 'Edit shared ride route' });
  await edit.click();
  await expect(page.getByLabel('Visibility')).toHaveCount(0);
  await page.getByRole('button', { name: 'Publish route to all riders' }).click();
  await expect(page.getByText('Route saved.', { exact: true })).toBeVisible();
  expect(Object.keys(state.saved).sort()).toEqual(['end_location_name', 'expected_updated_at', 'start_location_name', 'waypoints']);
  await edit.click();
  role = 'RIDER';
  await expect(page.getByRole('button', { name: 'Publish route to all riders' })).toHaveCount(0, { timeout: 10000 });
  await expect(edit).toHaveCount(0);
  await expect(page.getByLabel('Ride starting point')).toHaveAttribute('readonly', '');
});

test("leader edits persist as shared stops and are visible after reload", async ({
  page,
}) => {
  const state = await install(page);
  await page.route("**/api/v1/geocoding/search**", (r) =>
    r.fulfill({
      json: {
        results: [
          { name: "New meeting cafe", latitude: 9.929, longitude: 76.261 },
        ],
      },
    }),
  );
  await page.goto("/maps/ride-one");
  await page.getByRole("button", { name: "Edit shared ride route" }).click();
  await page.getByLabel("Ride starting point").fill("New cafe");
  await page.getByText("New meeting cafe", { exact: true }).click();
  await expect(page.getByLabel("Ride starting point")).toHaveValue(
    "New meeting cafe",
  );
  await page
    .getByRole("button", { name: "Publish route to all riders" })
    .click();
  await expect(page.getByText(/Route saved/)).toBeVisible();
  expect(state.saved.expected_updated_at).toBe("2026-10-19T00:00:00Z");
  expect(state.saved.waypoints[0]).toMatchObject({
    latitude: 9.929,
    longitude: 76.261,
    location_name: "New meeting cafe",
  });
  await page.reload();
  await expect(page.getByLabel("Ride starting point")).toHaveValue(
    "New meeting cafe",
  );
});
test('map publishing keeps an unplaced checkpoint through review and reload', async ({ page }) => {
  await installMobileFixtures(page);
  let published;
  await page.route(/\/api\/v1\/rides(?:\?.*)?$/, route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const query = new URL(route.request().url()).searchParams;
    expect(Number(query.get('draft_revision'))).toBeGreaterThan(0);
    expect(query.get('draft_request_id')).toBeTruthy();
    published = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { id: 'group-loop', ...published } });
  });
  const places = [
    { name: 'Kollam, Kerala, India', latitude: 8.8932, longitude: 76.5864 },
    { name: 'Lakeside Cafe', latitude: 9.42, longitude: 76.44 },
    { name: 'Vagamon Heights, Kerala, India', latitude: 9.6865, longitude: 76.906 },
  ];
  await page.route('**/api/v1/geocoding/search**', route => {
    const query = new URL(route.request().url()).searchParams.get('q').toLowerCase();
    return route.fulfill({ json: { results: places.filter(place => place.name.toLowerCase().includes(query)) } });
  });
  await page.goto('/rides');
  await page.getByRole('button', { name: 'Plan a ride', exact: true }).click();
  await page.getByLabel('Ride Title').fill('Club coffee ride');
  await page.getByLabel('Departure', { exact: true }).selectOption('IMMEDIATE');
  await page.getByRole('button', { name: 'Next: Route Details' }).click();
  for (const [label, query, place] of [['Starting point', 'Kollam', places[0]], ['Destination', 'Vagamon', places[2]]]) {
    const field = page.getByRole('group', { name: label, exact: true });
    await field.getByRole('textbox', { name: label, exact: true }).fill(query);
    await field.getByRole('button', { name: 'Find places' }).click();
    await field.getByRole('button', { name: new RegExp(place.name) }).click();
  }
  await page.getByRole('button', { name: 'Add Stopover' }).click();
  await page.getByPlaceholder('Stopover 1').fill('Lakeside');
  await page.getByRole('button', { name: 'Open Map' }).click();
  await page.getByRole('button', { name: 'Review Ride', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review Ride Details' });
  await expect(review.getByRole('listitem')).toHaveCount(3);
  await expect(review.getByRole('listitem').nth(1)).toContainText('Lakeside');
  await expect(review.getByRole('button', { name: 'Publish Ride' })).toBeDisabled();
  expect(published).toBeUndefined();
  await page.reload();
  await expect(page.getByLabel('Checkpoint 1', { exact: true })).toHaveValue('Lakeside');
  await page.getByLabel('Checkpoint 1', { exact: true }).fill('Lakeside Cafe');
  await page.getByRole('button', { name: 'Lakeside Cafe Landmark' }).click();
  await page.getByRole('button', { name: 'Review Ride', exact: true }).click();
  await review.getByRole('button', { name: 'Publish Ride' }).click();
  await expect.poll(() => published?.waypoints.map(point => point.location_name)).toEqual([
    'Kollam, Kerala, India', 'Lakeside Cafe', 'Vagamon Heights, Kerala, India',
  ]);
  expect(published.waypoints.map(point => point.sequence_order)).toEqual([0, 1, 2]);
});

test('a leader reorders repeated checkpoints without moving either endpoint', async ({ page }) => {
  const state = await install(page);
  const checkpoint = state.ride.waypoints[1];
  const fuel = { ...checkpoint, latitude: 9.935, location_name: 'Fuel' };
  state.ride.waypoints = [state.ride.waypoints[0], checkpoint, { ...checkpoint, location_name: 'Skip' },
    checkpoint, fuel, state.ride.waypoints[2]].map((point, sequence_order) => ({ ...point, sequence_order }));
  await page.goto('/maps/ride-one');
  await page.getByRole('button', { name: 'Edit shared ride route' }).click();
  await expect(page.getByRole('button', { name: 'Move checkpoint 1 earlier' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move checkpoint 4 later' })).toBeDisabled();
  await page.getByRole('button', { name: 'Remove checkpoint 2' }).click();
  await page.getByRole('button', { name: 'Move checkpoint 3 earlier' }).click();
  await page.getByRole('button', { name: 'Add Stopover' }).click();
  await page.getByRole('button', { name: 'Publish route to all riders' }).click();
  await expect(page.getByText('Choose a map location for route stop 5.')).toBeVisible();
  expect(state.saved).toBeNull();
  await page.getByRole('button', { name: 'Remove checkpoint 4' }).click();
  await page.getByRole('button', { name: 'Publish route to all riders' }).click();
  await expect(page.getByText('Route saved.', { exact: true })).toBeVisible();
  const names = ['Ride start', 'Checkpoint', 'Fuel', 'Checkpoint', 'Destination'];
  expect(state.saved.waypoints.map(point => point.location_name)).toEqual(names);
  expect(state.saved.waypoints.map(point => point.sequence_order)).toEqual([0, 1, 2, 3, 4]);
  expect(state.saved.waypoints[1].latitude).toBe(state.saved.waypoints[3].latitude);
  state.ride.waypoints.reverse();
  await page.reload();
  const fields = ['Ride starting point', 'Checkpoint 1', 'Checkpoint 2', 'Checkpoint 3', 'Ride destination'];
  for (const [index, label] of fields.entries()) await expect(page.getByLabel(label, { exact: true })).toHaveValue(names[index]);
});

test("participants receive route edits, share quick status, and open a precise meeting QR", async ({
  page,
}) => {
  const state = await install(page, { leader: false });
  await page.goto("/maps/ride-one");
  await expect(
    page.getByRole("button", { name: "Edit shared ride route" }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Ride starting point")).toHaveAttribute(
    "readonly",
    "",
  );
  state.ride = {
    ...state.ride,
    updated_at: "2026-10-19T02:00:00Z",
    waypoints: [
      { ...state.ride.waypoints[0], location_name: "Updated start" },
      ...state.ride.waypoints.slice(1),
    ],
  };
  await expect(page.getByLabel("Ride starting point")).toHaveValue(
    "Updated start",
    { timeout: 10000 },
  );
  await page.getByRole("button", { name: "Ride tools", exact: true }).click();
  await page.getByRole("button", { name: "Need fuel", exact: true }).click();
  await expect(page.getByText("Shared: Need fuel")).toBeVisible();
  expect(state.statuses[0].status).toBe("NEED_FUEL");
  await page
    .getByRole("button", { name: "Share meeting point", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Share meeting point" });
  await expect(dialog.getByRole('img', { name: 'Directions to Updated start' })).toBeVisible();
  await expect(dialog.getByText('9.930500, 76.260000', { exact: true })).toBeVisible();
  let destination;
  await page.route('https://www.google.com/maps/dir/?**', route => {
    destination = new URL(route.request().url()).searchParams.get('destination');
    return route.fulfill({ contentType: 'text/html', body: '<h1>Directions opened</h1>' });
  });
  await dialog.getByRole('button', { name: 'Open directions' }).click();
  await expect(dialog).toBeHidden();
  const review = page.getByRole('dialog', { name: 'Review the briefing before directions' });
  await expect(review.getByText('Meet at Updated start', { exact: true })).toBeVisible();
  expect(destination).toBeUndefined();
  await review.getByRole('button', { name: 'Continue to directions' }).click();
  await expect(page.getByRole('heading', { name: 'Directions opened' })).toBeVisible();
  expect(destination).toBe('9.9305,76.26');
});
test("a concurrent leader edit cannot silently overwrite a newer revision", async ({
  page,
}) => {
  const state = await install(page);
  await page.goto("/maps/ride-one");
  await page.getByRole("button", { name: "Edit shared ride route" }).click();
  state.ride = { ...state.ride, updated_at: "2026-10-19T03:00:00Z" };
  await page.route("**/api/v1/rides/ride-one", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 409,
          json: {
            message:
              "This ride was updated by another device. Reload before editing.",
          },
        })
      : route.fulfill({ json: state.ride }),
  );
  await page
    .getByRole("button", { name: "Publish route to all riders" })
    .click();
  await expect(page.getByText(/updated by another device/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancel edits" }),
  ).toBeVisible();
});

for (const viewport of [{ width: 320, height: 640 }, { width: 368, height: 796 }, { width: 390, height: 844 }, { width: 768, height: 844 }]) {
  test(`map remains touchable with an expanded planner at ${viewport.width}px`, async ({ page, context }, testInfo) => {
    await page.setViewportSize(viewport);
    await install(page);
    await page.goto('/maps/ride-one');
    await expect(page.getByLabel('Ride destination')).toHaveValue('Destination');
    const sheet = page.locator('.route-panel');
    await expect.poll(async () => (await sheet.boundingBox()).height).toBeLessThan(viewport.height * 0.47);
    const cookie = page.getByRole('button', { name: 'Cookie settings', exact: true });
    await expect(cookie).toBeVisible();
    const cookieBounds = await cookie.boundingBox();
    const status = await page.locator('.map-live-status').boundingBox();
    expect(cookieBounds.x).toBeGreaterThanOrEqual(status.x + status.width);
    const bounds = await sheet.boundingBox();
    expect(bounds.y - (status.y + status.height)).toBeGreaterThan(120);
    // Hit-test real map pixels: a visually blank gap must also accept map gestures.
    const point = { x: viewport.width / 4, y: (bounds.y + status.y + status.height) / 2 };
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('maplibregl-canvas'), point)).toBe(true);
    await page.getByRole('button', { name: 'Live sharing details' }).click();
    await expect(page.getByText('Ride-group sharing is off', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Live sharing details' }).click();
    await page.getByRole('button', { name: 'Edit shared ride route' }).click();
    await page.getByRole('button', { name: 'Collapse route planner' }).last().click();
    await expect(page.getByRole('button', { name: 'Publish route to all riders' })).toBeHidden();
    await expect.poll(async () => (await sheet.boundingBox()).height).toBeLessThan(100);
    await page.mouse.click(point.x, point.y);
    await expect(page.locator('#btn-set-start')).toBeVisible();
    await expect(page.locator('.maplibregl-popup-close-button')).toBeInViewport({ ratio: 1 });
    await page.locator('.maplibregl-popup-close-button').click();
    await page.getByRole('button', { name: 'Expand route planner' }).last().click();
    await page.getByRole('button', { name: 'Cancel edits' }).click();
    await page.getByRole('button', { name: 'Recalculate Route', exact: true }).click();
    await expect.poll(async () => {
      const markerBounds = await page.locator('.maplibregl-marker').filter({ hasText: /^(S|E|1)$/ }).evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      }));
      const sheetBounds = await sheet.boundingBox();
      return markerBounds.length === 3 && markerBounds.every(rect => rect.top >= status.y + status.height && rect.bottom <= sheetBounds.y);
    }).toBe(true);
    await page.getByRole('button', { name: 'START RIDE NAVIGATION' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'START RIDE NAVIGATION' })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath('map-planner-mobile.png') });
    // Emulated GPS emits on configuration changes; supply a current fix after editing.
    await context.setGeolocation({ latitude: 9.93, longitude: 76.26, accuracy: 10 });
    await startReviewedNavigation(page);
    await expect(page.getByText('Continue to stop 1', { exact: true })).toBeVisible();
  });
}

test('short phone viewport keeps destination results and cookie preferences reachable', async ({ page }) => {
  await install(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/api/v1/geocoding/search**', route => route.fulfill({ json: { results: [
    { name: 'Harbour meeting point', latitude: 9.933, longitude: 76.262 },
  ] } }));
  await page.goto('/maps/ride-one');
  await page.getByRole('button', { name: 'Edit shared ride route' }).click();
  // Exercise the constrained editing area without assuming a desktop-sized keyboard viewport.
  await page.setViewportSize({ width: 320, height: 420 });
  await page.getByLabel('Ride destination').fill('Harbour');
  const result = page.getByRole('button', { name: 'Harbour meeting point Landmark' });
  await result.scrollIntoViewIfNeeded();
  await expect(result).toBeInViewport({ ratio: 1 });
  await result.click();
  await expect(page.getByLabel('Ride destination')).toHaveValue('Harbour meeting point');
  await page.getByRole('button', { name: 'Publish route to all riders' }).click();
  await expect(page.getByText(/Route saved/)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole('button', { name: 'Cookie settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Cookies & storage', exact: true });
  await dialog.getByRole('button', { name: 'Save choices', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Cookie settings', exact: true })).toBeInViewport({ ratio: 1 });
});
