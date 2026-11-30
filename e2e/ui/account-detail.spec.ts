import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// Deterministic UI fixture: server functions are in-memory stubs (e2e/ui/functions.ts).
// Database behaviour is covered by tests/integration/coa-accounts-security.sql.

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test(`Account detail shows balance, facts, activity and history at ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/accounting/accounts/operating");
    await expect(page.getByRole("heading", { name: "1010 Operating bank" })).toBeVisible();
    await expect(page.getByText("Balance today")).toBeVisible();
    await expect(page.getByText("£2,100.00").first()).toBeVisible();
    const facts = page.getByRole("complementary", { name: "Contextual insights" });
    await expect(facts.getByRole("link", { name: "1000 Cash" })).toHaveAttribute(
      "href",
      "/accounting/accounts/cash",
    );
    await expect(facts.getByText("Example Bank")).toBeVisible();
    const table = page.getByRole("table", { name: "Transactions on this account" });
    await expect(table.getByText("Opening balance")).toBeVisible();
    await expect(table.getByRole("link", { name: "#100" })).toHaveAttribute(
      "href",
      /\/accounting\?tab=journals&journal=journal-0/,
    );
    await expect(page.getByText("30 lines · page 1 of 2")).toBeVisible();
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText("page 2 of 2")).toBeVisible();
    await expect(table.getByText("Closing balance")).toBeVisible();
    await expect(page.getByText("Edited by Priya Shah")).toBeVisible();
    await expect(page.getByText("Main operating account").last()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });
}

test("An invalid date range is explained instead of queried", async ({ page }) => {
  await page.goto("/accounting/accounts/operating");
  await page.getByLabel("From").fill("2026-12-31");
  await page.getByLabel("To").fill("2026-01-01");
  await expect(page.getByRole("alert")).toHaveText(
    "Choose a start date on or before the end date.",
  );
});

test("An empty range shows the opening balance", async ({ page }) => {
  await page.goto("/accounting/accounts/operating?activity=empty");
  await expect(page.getByText("No posted transactions in this range")).toBeVisible();
  await expect(page.getByText("Opening balance 600.00. Try a wider date range.")).toBeVisible();
});

test("Archived accounts are restored only after confirmation", async ({ page }) => {
  await page.goto("/accounting/accounts/operating?archived=true");
  await expect(page.getByText("Archived", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit account" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restore" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Restore 1010 Operating bank?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Restore" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Restore account" }).click();
  await expect(page.getByRole("button", { name: "Edit account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Archive" })).toBeVisible();
});

test("Read-only members see the account without management actions", async ({ page }) => {
  await page.goto("/accounting/accounts/operating?readonly=true");
  await expect(page.getByRole("heading", { name: "1010 Operating bank" })).toBeVisible();
  await expect(page.getByRole("link", { name: "General ledger" })).toBeVisible();
  for (const name of ["Edit account", "Archive", "Restore", "Post journal"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(page.getByRole("link", { name: "Post journal" })).toHaveCount(0);
});

test("A missing account shows an error state, not a blank page", async ({ page }) => {
  await page.goto("/accounting/accounts/missing");
  await expect(page.getByText("Could not load this account")).toBeVisible();
});

test("The chart links each account to its detail page", async ({ page }) => {
  await page.goto("/accounting");
  const chart = page.getByRole("region", { name: "Chart of accounts" });
  await expect(chart.getByRole("link", { name: "Operating bank" })).toHaveAttribute(
    "href",
    "/accounting/accounts/operating",
  );
});
