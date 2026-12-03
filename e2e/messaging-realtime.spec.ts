import { expect, test } from "@playwright/test";

/**
 * Two-browser realtime messaging acceptance.
 * Requires STREAKBOOKS_E2E_MESSAGING=1 plus two authenticated storage states
 * (MESSAGING_USER_A_STATE / MESSAGING_USER_B_STATE) against a migrated staging app.
 * Skips cleanly when credentials are absent so CI remains honest.
 */
const enabled = process.env["STREAKBOOKS_E2E_MESSAGING"] === "1";
const stateA = process.env["MESSAGING_USER_A_STATE"];
const stateB = process.env["MESSAGING_USER_B_STATE"];
const baseURL = process.env["PLAYWRIGHT_BASE_URL"] ?? "http://localhost:8080";
const portalEnabled = process.env["STREAKBOOKS_E2E_MESSAGING_PORTAL"] === "1";
const portalState = process.env["MESSAGING_PORTAL_STATE"];
const portalUserAState = process.env["MESSAGING_PORTAL_USER_A_STATE"];
const portalUserBState = process.env["MESSAGING_PORTAL_USER_B_STATE"];
const portalConversationA = process.env["MESSAGING_PORTAL_USER_A_CONVERSATION_ID"];
const portalConversationB = process.env["MESSAGING_PORTAL_USER_B_CONVERSATION_ID"];
const portalMarkerA = process.env["MESSAGING_PORTAL_USER_A_MESSAGE_MARKER"];
const portalMarkerB = process.env["MESSAGING_PORTAL_USER_B_MESSAGE_MARKER"];
const portalInternalMarker = process.env["MESSAGING_PORTAL_INTERNAL_NOTE_MARKER"];
const portalIsolationReady = Boolean(
  portalEnabled &&
    portalUserAState &&
    portalUserBState &&
    portalConversationA &&
    portalConversationB &&
    portalConversationA !== portalConversationB &&
    portalMarkerA &&
    portalMarkerB &&
    portalMarkerA !== portalMarkerB &&
    portalInternalMarker,
);

test.describe("messaging realtime (two browsers)", () => {
  test.skip(!enabled || !stateA || !stateB, "Set STREAKBOOKS_E2E_MESSAGING=1 and dual auth states");

  test("authorised peers exchange a durable DM", async ({ browser }) => {
    const contextA = await browser.newContext({
      storageState: stateA,
      baseURL,
    });
    const contextB = await browser.newContext({
      storageState: stateB,
      baseURL,
    });
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    await pageA.goto("/messages");
    await expect(pageA.getByRole("heading", { name: "Messages" })).toBeVisible();
    await pageB.goto("/messages");
    await expect(pageB.getByRole("heading", { name: "Messages" })).toBeVisible();

    await pageA.getByRole("button", { name: "New message" }).click();
    // Peer discovery UI: select first eligible peer when present.
    const peer = pageA.locator('[aria-label="New direct message"] button').first();
    if (await peer.count()) {
      await peer.click();
    }

    const body = `e2e-messaging-${Date.now()}`;
    await pageA.getByLabel("Message").fill(body);
    await pageA.getByRole("button", { name: "Send" }).click();
    await expect(pageA.getByText(body)).toBeVisible({ timeout: 20_000 });
    await expect(pageB.getByText(body)).toBeVisible({ timeout: 30_000 });

    await contextA.close();
    await contextB.close();
  });

  test("connection health and thread search controls are present", async ({ browser }) => {
    const contextA = await browser.newContext({
      storageState: stateA,
      baseURL,
    });
    const pageA = await contextA.newPage();
    await pageA.goto("/messages");
    await expect(pageA.getByRole("heading", { name: "Messages" })).toBeVisible();
    await expect(pageA.getByRole("button", { name: "Mentions" })).toBeVisible();
    await expect(pageA.getByRole("button", { name: "Files" })).toBeVisible();
    await expect(pageA.getByRole("button", { name: "New channel" })).toBeVisible();
    await expect(pageA.getByRole("button", { name: "Apply search" })).toBeVisible();
    await expect(pageA.getByRole("button", { name: "Mark all read" })).toBeVisible();
    await expect(pageA.getByRole("link", { name: "Settings" })).toBeVisible();
    await contextA.close();
  });

  test("open thread exposes copy link and leave confirmation affordances", async ({ browser }) => {
    const contextA = await browser.newContext({
      storageState: stateA,
      baseURL,
    });
    const pageA = await contextA.newPage();
    await pageA.goto("/messages");
    const firstConversation = pageA.locator('[aria-label="Conversation list"] button').first();
    if ((await firstConversation.count()) === 0) {
      test.skip(true, "No conversations available for copy-link assertion");
    }
    await firstConversation.click();
    await expect(pageA.getByRole("button", { name: "Copy link" })).toBeVisible();
    await expect(pageA.getByRole("button", { name: "Leave" })).toBeVisible();
    await expect(pageA.getByText(/Drop\/paste file to attach/i)).toBeVisible();
    await contextA.close();
  });

  test("mark unread and reply controls appear in an open thread", async ({ browser }) => {
    const contextA = await browser.newContext({
      storageState: stateA,
      baseURL,
    });
    const pageA = await contextA.newPage();
    await pageA.goto("/messages");
    const firstConversation = pageA.locator('[aria-label="Conversation list"] button').first();
    if ((await firstConversation.count()) === 0) {
      test.skip(true, "No conversations available for mark-unread/reply assertion");
    }
    await firstConversation.click();
    await expect(pageA.getByRole("button", { name: "Mark unread" })).toBeVisible();
    await expect(pageA.getByLabel("Search in this conversation")).toBeVisible();
    await contextA.close();
  });
});

test.describe("firm multi-client isolation (gated)", () => {
  const firmEnabled = process.env["STREAKBOOKS_E2E_MESSAGING_FIRM"] === "1";
  const firmState = process.env["MESSAGING_FIRM_STATE"];
  const clientAPath = process.env["MESSAGING_FIRM_CLIENT_A_PATH"];
  const clientBPath = process.env["MESSAGING_FIRM_CLIENT_B_PATH"];
  const clientAMarker = process.env["MESSAGING_FIRM_CLIENT_A_CONVERSATION_MARKER"];
  const clientBMarker = process.env["MESSAGING_FIRM_CLIENT_B_CONVERSATION_MARKER"];
  const firmIsolationReady = Boolean(
    firmEnabled &&
    firmState &&
    clientAPath &&
    clientBPath &&
    clientAPath !== clientBPath &&
    clientAMarker &&
    clientBMarker &&
    clientAMarker !== clientBMarker,
  );

  test.skip(
    !firmIsolationReady,
    "Set firm auth state, distinct client paths, and unique seeded conversation markers",
  );

  test("accountant workspace does not expose another client's conversation", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: firmState,
      baseURL,
    });
    const page = await context.newPage();

    await page.goto(clientAPath!);
    await expect(page.getByRole("heading", { name: "Messages" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator("body")).toContainText(clientAMarker!);
    await expect(page.locator("body")).not.toContainText(clientBMarker!);

    await page.goto(clientBPath!);
    await expect(page.getByRole("heading", { name: "Messages" })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator("body")).toContainText(clientBMarker!);
    await expect(page.locator("body")).not.toContainText(clientAMarker!);
    await expect(page.getByRole("button", { name: "Accountant chat" })).toBeVisible();

    await context.close();
  });
});

test.describe("portal messaging bridge", () => {
  test("customer portal Message Business control is reachable", async ({ browser }) => {
    test.skip(
      !portalEnabled || !portalState,
      "Set STREAKBOOKS_E2E_MESSAGING_PORTAL=1 and MESSAGING_PORTAL_STATE",
    );
    const context = await browser.newContext({
      storageState: portalState,
      baseURL,
    });
    const page = await context.newPage();
    await page.goto("/portal/app/invoices");
    await expect(page.getByRole("heading").first()).toBeVisible({ timeout: 20_000 });
    const firstInvoice = page.locator('a[href*="/portal/app/invoices/"]').first();
    if ((await firstInvoice.count()) === 0) {
      test.skip(true, "No portal invoices available");
    }
    await firstInvoice.click();
    await expect(page.getByRole("button", { name: /Message Business/i })).toBeVisible();
    await context.close();

  test("portal record discussions are isolated by membership", async ({ browser }) => {
    test.skip(
      !portalIsolationReady,
      "Set two portal auth states, distinct conversation IDs, unique message markers, and an internal-note marker",
    );
    const contextA = await browser.newContext({ storageState: portalUserAState, baseURL });
    const contextB = await browser.newContext({ storageState: portalUserBState, baseURL });
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();
    const threadPath = (id: string) => `/portal/app/messages?conversation=${encodeURIComponent(id)}`;

    await pageA.goto(threadPath(portalConversationA!));
    await expect(pageA.locator("body")).toContainText(portalMarkerA!, { timeout: 20_000 });
    await expect(pageA.locator("body")).not.toContainText(portalMarkerB!);
    await expect(pageA.locator("body")).not.toContainText(portalInternalMarker!);

    await pageB.goto(threadPath(portalConversationB!));
    await expect(pageB.locator("body")).toContainText(portalMarkerB!, { timeout: 20_000 });
    await expect(pageB.locator("body")).not.toContainText(portalMarkerA!);
    await expect(pageB.locator("body")).not.toContainText(portalInternalMarker!);

    const crossCustomerA = await contextA.newPage();
    await crossCustomerA.goto(threadPath(portalConversationB!));
    await expect(crossCustomerA.locator("body")).not.toContainText(portalMarkerB!);

    const crossCustomerB = await contextB.newPage();
    await crossCustomerB.goto(threadPath(portalConversationA!));
    await expect(crossCustomerB.locator("body")).not.toContainText(portalMarkerA!);

    await contextA.close();
    await contextB.close();
  });
  });
});
