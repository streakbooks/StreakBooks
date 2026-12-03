import { expect, test } from "@playwright/test";

test("transaction routes switch to full-width navigation, open in new tabs, and browser Back restores the sidebar", async ({
  page,
  context,
}) => {
  await page.goto("/sales");
  await expect(page.locator('[data-workspace-mode="workspace"]')).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

  const createLink = page.getByRole("link", { name: "New invoice" });
  const popupReady = context.waitForEvent("page");
  await createLink.click({ modifiers: ["Control"] });
  const popup = await popupReady;
  await expect(popup).toHaveURL(/\/sales\/invoices\/new$/);
  await expect(popup.locator('[data-workspace-mode="transaction"]')).toBeVisible();
  expect(page.url()).toMatch(/\/sales$/);
  await popup.close();

  await createLink.click();
  await expect(page.locator('[data-workspace-mode="transaction"]')).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Transaction navigation" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "New invoice workspace" })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/sales$/);
  await expect(page.locator('[data-workspace-mode="workspace"]')).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("new bill resets horizontal workspace scroll so transaction navigation stays visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/purchases");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();

  await page.evaluate(() => {
    const wideWorkspace = document.createElement("div");
    wideWorkspace.setAttribute("aria-hidden", "true");
    wideWorkspace.style.width = "2200px";
    wideWorkspace.style.height = "1px";
    document.body.append(wideWorkspace);
    window.scrollTo({ left: 400, top: 0 });
  });
  await expect.poll(() => page.evaluate(() => window.scrollX)).toBeGreaterThan(0);

  await page.getByRole("link", { name: "New bill" }).click();
  await expect(page).toHaveURL(/\/purchases\/bills\/new$/);
  await expect(page.locator('[data-workspace-mode="transaction"]')).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Transaction navigation" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "New bill workspace" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollX)).toBe(0);

  await page.goBack();
  await expect(page).toHaveURL(/\/purchases$/);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});

test("unsaved transaction edits block module navigation until the user chooses", async ({
  page,
}) => {
  await page.goto("/sales/invoices/new");
  await page.getByRole("textbox", { name: "Invoice number" }).fill("INV-UNSAVED");
  await page.getByRole("link", { name: "Modules" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("unsaved changes");

  await dialog.getByRole("button", { name: "Stay and edit" }).click();
  await expect(page.getByRole("textbox", { name: "Invoice number" })).toHaveValue("INV-UNSAVED");
  await page.getByRole("link", { name: "Modules" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Leave and discard" }).click();
  await expect(page).toHaveURL(/\/sales$/);
});

test("journal drafts, bank imports, reconciliation and contact imports use transaction mode", async ({
  page,
}) => {
  for (const [url, heading] of [
    ["/accounting/journals/drafts/draft-123", "Edit journal draft"],
    ["/banking/import", "Import bank statement"],
    ["/banking/reconcile", "Reconcile bank transactions"],
    ["/contacts/import", "Import contacts"],
  ] as const) {
    await page.goto(url);
    await expect(page.locator('[data-workspace-mode="transaction"]')).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Transaction navigation" })).toBeVisible();
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
});

test("a successful bank import clears the unsaved-change guard", async ({ page }) => {
  await page.goto("/banking/import");
  await page.getByRole("textbox", { name: "Statement content" }).fill("statement rows");
  await page.getByRole("link", { name: "Modules" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("unsaved changes");
  await dialog.getByRole("button", { name: "Stay and edit" }).click();

  await page.getByRole("button", { name: "Import statement" }).click();
  await page.getByRole("link", { name: "Modules" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/sales$/);
});

test("all reporting subsection destinations are native addressable tabs", async ({ page }) => {
  await page.goto("/reports?tab=home");
  const tabs = page.getByRole("tablist", { name: "Reporting modules" });
  await expect(tabs.getByRole("tab")).toHaveCount(11);
  for (const label of [
    "Reporting home",
    "Standard reports",
    "Custom reports",
    "Management reports",
    "Report packs",
    "Adviser",
    "Drafts & review",
    "Published",
    "Archived",
    "Scheduled delivery",
    "Templates",
  ]) {
    const link = tabs.getByRole("tab", { name: label });
    await expect(link).toHaveAttribute("href", /\/reports\?[^ ]*tab=/);
  }
  await tabs.getByRole("tab", { name: "Published", exact: true }).click();
  await expect(page).toHaveURL(/tab=published/);
  await expect(tabs.getByRole("tab", { name: "Published", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.reload();
  await expect(tabs.getByRole("tab", { name: "Published", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("Ctrl-click and middle-click open independently without navigating the source", async ({
  page,
  context,
}) => {
  await page.goto("/accounting?tab=coa");
  const journal = page.getByRole("tab", { name: "Journals" });
  await expect(journal).toHaveAttribute("href", /tab=journals/);
  const origin = page.url();
  const popupReady = context.waitForEvent("page");
  await journal.click({ modifiers: ["Control"] });
  const popup = await popupReady;
  await expect(popup).toHaveURL(/tab=journals/);
  await expect(popup.getByTestId("active-accounting-tab")).toHaveText("journals");
  expect(page.url()).toBe(origin);
  await popup.close();

  const middleClickPopup = context.waitForEvent("page");
  await journal.click({ button: "middle" });
  const middle = await middleClickPopup;
  await expect(middle).toHaveURL(/tab=journals/);
  expect(page.url()).toBe(origin);
  await middle.close();
});

test("browser contextmenu remains native and copying a URL never requires a custom widget", async ({
  page,
}) => {
  await page.goto("/files");
  const folder = page.getByRole("link", { name: "Folder A" });
  await expect(folder).toHaveAttribute("href", /folder=folder-a/);
  const notCancelled = await folder.evaluate((element) =>
    element.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }),
    ),
  );
  expect(notCancelled).toBe(true);
  await folder.click();
  await expect(page.getByTestId("active-folder")).toHaveText("folder-a");
  await page.reload();
  await expect(page.getByTestId("active-folder")).toHaveText("folder-a");
  await page.goBack();
  await expect(page.getByTestId("active-folder")).toHaveText("root");
});

test("report pack deep links preserve identity and exclude invalid record references", async ({
  page,
  context,
}) => {
  await page.goto("/reports?tab=packs");
  const pack = page.getByRole("link", { name: "Open report pack" });
  const newTab = context.waitForEvent("page");
  await pack.click({ modifiers: ["Control"] });
  const opened = await newTab;
  await expect(opened.getByTestId("active-report-pack")).toHaveText(
    "deafcafe-1111-4111-8111-aabc12345678",
  );
  await opened.reload();
  await expect(opened.getByTestId("active-report-pack")).toHaveText(
    "deafcafe-1111-4111-8111-aabc12345678",
  );
  await opened.close();
  await page.goto("/reports?tab=packs&pack=not-valid");
  await expect(page.getByTestId("active-report-pack")).toHaveText("none");
});

test("keyboard arrow, Home and End keys navigate hyperlink tabs", async ({ page }) => {
  await page.goto("/accounting?tab=coa");
  const tabs = page.getByRole("tablist", { name: "Accounting tabs" });
  const first = tabs.getByRole("tab", { name: "Chart of accounts" });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("active-accounting-tab")).toHaveText("journals");
  await page.keyboard.press("End");
  await expect(page.getByTestId("active-accounting-tab")).toHaveText("fx");
  await page.keyboard.press("Home");
  await expect(page.getByTestId("active-accounting-tab")).toHaveText("coa");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("active-accounting-tab")).toHaveText("fx");
});
