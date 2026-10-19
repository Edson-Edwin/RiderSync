import { test, expect } from "@playwright/test";
import {
  installMobileFixtures,
  mobileUser,
  mobileRide,
} from "./fixtures/mobile";
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
test("chat replies, mentions, reactions, pins, search and meeting cards persist across reload", async ({
  page,
}) => {
  await installMobileFixtures(page);
  const messages = [
    {
      id: "message-one",
      ride_id: "ride-one",
      sender_id: "rider-two",
      sender_name: "Anita",
      content: "Meet at the cafe",
      sequence: "1",
      timestamp: new Date().toISOString(),
      recipient_count: 1,
      metadata: {},
      reactions: {},
    },
  ];
  await page.route("**/api/v1/rides/ride-one", (r) =>
    r.fulfill({
      json: {
        ...mobileRide,
        waypoints: [
          { latitude: 9.93, longitude: 76.26, location_name: "Start cafe" },
          { latitude: 9.94, longitude: 76.27, location_name: "Finish" },
        ],
      },
    }),
  );
  await page.route("**/api/v1/rides/ride-one/participants", (r) =>
    r.fulfill({
      json: [
        {
          user_id: mobileUser.id,
          full_name: mobileUser.full_name,
          status: "ACCEPTED",
        },
        { user_id: "rider-two", full_name: "Anita", status: "ACCEPTED" },
      ],
    }),
  );
  await page.route("**/api/v1/chat/**", (r) => {
    const url = new URL(r.request().url()),
      path = url.pathname.split("/").at(-1),
      body =
        r.request().method() === "POST" ? r.request().postDataJSON() : null;
    if (path === "events") return r.fulfill({ status: 503, json: {} });
    if (path === "messages") {
      if (body) {
        const metadata = { ...body.metadata };
        if (metadata.reply_to)
          metadata.reply = {
            id: messages[0].id,
            sender: "Anita",
            content: messages[0].content,
          };
        const m = {
          ...messages[0],
          id: "message-" + (messages.length + 1),
          sender_id: mobileUser.id,
          sender_name: mobileUser.full_name,
          sequence: String(messages.length + 1),
          content: body.content,
          metadata,
          reactions: {},
          pinned: false,
        };
        messages.push(m);
        return r.fulfill({ status: 201, json: m });
      }
      const q = url.searchParams.get("q"),
        pinned = url.searchParams.get("pinned");
      return r.fulfill({
        json: {
          version: 2,
          cleared_through: "0",
          has_more: false,
          messages: messages.filter(
            (m) =>
              (!q || m.content.toLowerCase().includes(q.toLowerCase())) &&
              (!pinned || m.pinned),
          ),
        },
      });
    }
    if (path === "actions") {
      const m = messages.find((m) => m.id === body.message_id);
      if (body.action === "pin") m.pinned = body.enabled;
      else m.reactions = body.enabled ? { [body.emoji]: [mobileUser.id] } : {};
      return r.fulfill({ json: { saved: true } });
    }
    if (path === "receipts")
      return r.fulfill({ json: body ? { updated: 1 } : messages });
    return r.fulfill({ json: { messages: [] } });
  });
  await page.goto("/rides/ride-one/chat");
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await page.getByLabel("Mention rider").selectOption("rider-two");
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("@Anita I will meet you there");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator("blockquote")).toContainText("Meet at the cafe");
  expect(messages[1].metadata.mentions).toEqual(["rider-two"]);
  const first = page.locator('[data-message-id="message-one"]');
  await first
    .getByRole("combobox", { name: "React to message from Anita" })
    .selectOption("👍");
  await expect(first.getByRole("button", { name: "👍 1" })).toBeVisible();
  await first.getByRole("button", { name: "Pin", exact: true }).click();
  await expect(first.getByText("Pinned by ride leader")).toBeVisible();
  await page
    .getByLabel("Share ride stop")
    .selectOption({ label: "Start cafe" });
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.locator(".chat-meeting").getByText("Open directions ↗"),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("blockquote")).toBeVisible();
  await page.getByRole("searchbox").fill("meet at");
  await expect(page.locator(".chat-content")).toHaveCount(2);
  await page.getByRole("searchbox").fill("not present");
  await expect(page.getByText("No matching messages.")).toBeVisible();
  await page.getByRole("searchbox").fill("");
  await page.getByRole("button", { name: "Pinned messages" }).click();
  await expect(page.locator(".chat-content")).toHaveCount(1);
});
