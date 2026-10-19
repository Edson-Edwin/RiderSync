import { test, expect } from "@playwright/test";
import { installMobileFixtures, mobileUser } from "./fixtures/mobile";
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
test("navigation starts at current GPS, follows ordered ride stops, and advances remaining distance", async ({
  page,
  context,
}) => {
  const state = await install(page);
  await page.goto("/maps/ride-one");
  await page.getByRole("button", { name: "START RIDE NAVIGATION" }).click();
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
  await context.setGeolocation({
    latitude: 9.9305,
    longitude: 76.26,
    accuracy: 10,
  });
  await expect(
    page.getByText("Continue to stop 2", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/m remaining$/)).not.toHaveText(initial);
  await context.setGeolocation({
    latitude: 9.931,
    longitude: 76.26,
    accuracy: 10,
  });
  await expect(
    page.getByText("Continue to stop 3", { exact: true }),
  ).toBeVisible();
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
  await expect(dialog.locator("svg")).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "Open directions" }),
  ).toHaveAttribute("href", /destination=9.9305,76.26/);
  await dialog.getByRole("button", { name: "Close meeting point" }).click();
  await expect(dialog).toBeHidden();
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
