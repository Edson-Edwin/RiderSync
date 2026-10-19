import { test, expect } from "@playwright/test";
import { installMobileFixtures, mobileUser } from "./fixtures/mobile";
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test("account controls revoke devices, export data and track deletion requests", async ({
  page,
}) => {
  await installMobileFixtures(page);
  const state = {
    sessions: [
      {
        id: "session-one",
        user_agent: "Firefox on Android",
        last_used_at: new Date().toISOString(),
        ip_address: "192.0.2.1",
      },
    ],
    deleted: false,
  };
  await page.route("**/api/v1/users/me/sessions**", (r) => {
    if (r.request().method() === "DELETE") state.sessions = [];
    return r.fulfill({ json: state.sessions });
  });
  await page.route("**/api/v1/users/me/mfa", (r) =>
    r.fulfill({ json: { enabled: false } }),
  );
  await page.route("**/api/v1/users/me/export", (r) => {
    expect(r.request().postDataJSON().password).toBe("AccountPassword123!");
    return r.fulfill({
      json: { profile: mobileUser, motorcycles: [], emergency_contacts: [] },
    });
  });
  await page.route("**/api/v1/users/me/deletion-request", (r) => {
    state.deleted = r.request().postDataJSON().confirmation === "DELETE";
    return r.fulfill({ json: { id: "case-delete", status: "OPEN" } });
  });
  await page.goto("/profile");
  await expect(page.getByText("Firefox on Android")).toBeVisible();
  await page
    .getByRole("button", { name: "Revoke session", exact: true })
    .click();
  await expect(
    page.getByText("Session renewal revoked.", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Account confirmation password")
    .fill("AccountPassword123!");
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download account export" }).click();
  expect((await downloaded).suggestedFilename()).toBe("ridersync-account.json");
  await page.getByLabel("Type DELETE to request deletion").fill("DELETE");
  await page
    .getByRole("button", { name: "Request account deletion", exact: true })
    .click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Deletion request case-delete" }),
  ).toBeVisible();
  expect(state.deleted).toBe(true);
  await expect(page.locator("body")).toHaveJSProperty(
    "scrollWidth",
    await page.locator("body").evaluate((el) => el.clientWidth),
  );
});
test("authenticator setup displays recovery codes only after server confirmation", async ({
  page,
}) => {
  await installMobileFixtures(page);
  let enabled = false;
  await page.route("**/api/v1/users/me/mfa", (r) =>
    r.fulfill({ json: { enabled } }),
  );
  await page.route("**/api/v1/users/me/mfa/setup", (r) =>
    r.fulfill({
      json: {
        secret: "JBSWY3DPEHPK3PXP",
        uri: "otpauth://totp/RiderSync:test?secret=JBSWY3DPEHPK3PXP&issuer=RiderSync",
      },
    }),
  );
  await page.route("**/api/v1/users/me/mfa/enable", (r) => {
    if (r.request().postDataJSON().code !== "123456")
      return r.fulfill({
        status: 400,
        json: { message: "Authenticator code is incorrect" },
      });
    enabled = true;
    return r.fulfill({ json: { recovery_codes: ["test-recovery-code-once"] } });
  });
  await page.goto("/profile");
  await page
    .getByLabel("Account confirmation password")
    .fill("AccountPassword123!");
  await page.getByRole("button", { name: "Set up authenticator" }).click();
  await expect(page.getByText(/Manual setup key/)).toBeVisible();
  await page
    .getByLabel("Authenticator or recovery code", { exact: true })
    .fill("000000");
  await page
    .getByRole("button", { name: "Enable two-step verification" })
    .click();
  await expect(page.getByText("Authenticator code is incorrect")).toBeVisible();
  await expect(page.getByText("test-recovery-code-once")).toHaveCount(0);
  await page
    .getByLabel("Authenticator or recovery code", { exact: true })
    .fill("123456");
  await page
    .getByRole("button", { name: "Enable two-step verification" })
    .click();
  await expect(page.getByText("test-recovery-code-once")).toBeVisible();
  await page.getByRole("button", { name: "I saved my recovery codes" }).click();
  await expect(page.getByText("test-recovery-code-once")).toHaveCount(0);
});
test("support reports appear in the user history and admins can record a review", async ({
  page,
}) => {
  await installMobileFixtures(page);
  const records = [];
  await page.route("**/api/v1/users/me/support-cases", (r) => {
    if (r.request().method() === "POST") {
      records.push({
        ...r.request().postDataJSON(),
        id: "case-one",
        status: "OPEN",
      });
      return r.fulfill({ json: records[0] });
    }
    return r.fulfill({ json: records });
  });
  await page.route("**/api/v1/admin/operations/cases**", (r) => {
    if (r.request().method() === "PATCH") {
      Object.assign(records[0], r.request().postDataJSON());
      return r.fulfill({ json: records[0] });
    }
    return r.fulfill({
      json: records.filter(
        (c) =>
          c.status === new URL(r.request().url()).searchParams.get("status"),
      ),
    });
  });
  await page.goto("/support");
  await page.getByLabel("Request type").selectOption("MODERATION");
  await page
    .getByLabel("Subject", { exact: true })
    .fill("Unsafe messages in ride chat");
  await page
    .getByLabel("What happened?")
    .fill("Please review message 42 in our ride group.");
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect(
    page.getByText("Request submitted. Reference: case-one"),
  ).toBeVisible();
  await expect(
    page.getByRole("article").getByText("Unsafe messages in ride chat"),
  ).toBeVisible();
  await page.goto("/admin");
  await page.getByRole("button", { name: "Operations", exact: true }).click();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await page
    .getByLabel("Reason and action taken")
    .fill("Reviewed message and contacted the organizer.");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(
    page.getByText("Review saved and recorded in the audit history."),
  ).toBeVisible();
  expect(records[0].status).toBe("IN_REVIEW");
});
for (const path of ["privacy", "terms", "cancellations", "location-sharing"])
  test(`${path} help page is public and readable on mobile`, async ({
    page,
  }) => {
    await installMobileFixtures(page);
    await page.goto("/" + path);
    await expect(page.locator(".help-page h1")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      page.getByRole("link", { name: "Cookies and storage", exact: true }),
    ).toBeVisible();
  });
