import { expect, test } from "@playwright/test";

const acme = "20000000-0000-4000-8000-0000000000a1";
const table = (page: import("@playwright/test").Page) =>
  page.getByRole("table", { name: "Organisations", exact: true });

test("overview insights show health, renewals, past due, mix and alerts", async ({ page }) => {
  await page.goto("/platform/insights");
  const health = page.getByRole("definition").filter({ hasText: "%" });
  await expect(page.getByText("30%", { exact: true })).toBeVisible();
  await expect(page.getByText("5%", { exact: true })).toBeVisible();
  await expect(health.first()).toBeVisible();
  const alerts = page.getByRole("list", { name: "Operational alerts" });
  await expect(alerts.getByRole("listitem").first()).toContainText("Open incidents");
  await expect(alerts).toContainText("3 Payment provider events failed");
  await expect(alerts).toContainText("1 Subscriptions past due");
  await expect(alerts).not.toContainText("Approvals");
  const renewals = page.getByRole("table", { name: "Upcoming renewals" });
  await expect(renewals).toContainText("Acme Traders");
  await expect(renewals).toContainText("£29.00");
  await expect(page.getByRole("table", { name: "Past due subscriptions" })).toContainText(
    "Cedar Clinic",
  );
  await expect(page.getByRole("list", { name: "Businesses by industry" })).toContainText("Retail");
  await expect(page.getByRole("list", { name: "Product adoption" })).toContainText(
    "Invoices per month",
  );
  await renewals.getByRole("link", { name: "Acme Traders" }).click();
  await expect(page).toHaveURL(new RegExp(`/platform/customers/${acme}$`));
});

test("insights withhold money without billing access and say when all is quiet", async ({
  page,
}) => {
  await page.goto("/platform/insights?nobilling=1&quiet=1");
  await expect(page.getByRole("table", { name: "Upcoming renewals" })).toContainText("Hidden");
  await expect(page.getByText("Nothing needs attention right now.")).toBeVisible();
  await expect(page.getByText("No subscriptions are past due.")).toBeVisible();
});

test("a failed insights request shows a retryable error", async ({ page }) => {
  await page.goto("/platform/insights?insightsfail=1");
  await expect(page.getByText("Could not load insights")).toBeVisible();
});

test("the organisation directory searches, filters and paginates", async ({ page }) => {
  await page.goto("/platform/customers");
  await expect(page.getByText("63 organisations · page 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText("page 2 of 2")).toBeVisible();
  await page.reload();
  await expect(page.getByText("page 2 of 2")).toBeVisible();

  await page.getByLabel("Status").selectOption("suspended");
  await expect(table(page).getByRole("row")).toHaveCount(2);
  await expect(table(page)).toContainText("Cedar Clinic");
  await expect(table(page)).toContainText("Suspended");
  await page.getByLabel("Status").selectOption("");
  await page.getByLabel("Industry").selectOption("retail");
  await expect(table(page)).toContainText("Acme Traders");
  await expect(table(page).getByRole("row")).toHaveCount(2);

  await page.getByPlaceholder("Name or organisation id").fill("nothing like this");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("No organisations match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("63 organisations · page 1 of 2")).toBeVisible();
});

test("an organisation record shows team, usage, support and history", async ({ page }) => {
  await page.goto("/platform/customers");
  await table(page).getByRole("link", { name: "Acme Traders" }).click();
  await expect(page.getByRole("heading", { name: "Acme Traders" })).toBeVisible();
  await expect(page.getByText("£29.00 per month")).toBeVisible();
  await expect(page.getByText("1 active add-on · offer pending")).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Organisation sections" });

  await tabs.getByRole("link", { name: "Users and roles" }).click();
  const members = page.getByRole("table", { name: "Members" });
  await expect(members.getByRole("row").filter({ hasText: "Alex Owner" })).toContainText("On");
  await expect(members).toContainText("sam@acme.test");

  await tabs.getByRole("link", { name: "Usage" }).click();
  await expect(page.getByRole("table", { name: "Usage" })).toContainText("1,234");
  await expect(page.getByRole("link", { name: "View entitlements and limits" })).toHaveAttribute(
    "href",
    new RegExp(`/platform/subscriptions/${acme}\\?tab=entitlements`),
  );

  await tabs.getByRole("link", { name: "Support" }).click();
  await expect(page.getByRole("list", { name: "Service cases" })).toContainText(
    "Bank feed stopped",
  );
  await expect(page.getByRole("list", { name: "Support access grants" })).toContainText(
    "Investigate bank feed",
  );

  await tabs.getByRole("link", { name: "Activity and audit" }).click();
  await expect(page.getByRole("list", { name: "Subscription activity" })).toContainText(
    "Paid subscription activated",
  );
  await expect(page.getByRole("list", { name: "Administrative audit" })).toContainText(
    "Onboarding help",
  );
  await page.reload();
  await expect(page.getByRole("list", { name: "Administrative audit" })).toBeVisible();
});

test("restricted staff see what is withheld and why", async ({ page }) => {
  await page.goto(`/platform/customers/${acme}?nobilling=1&nosupport=1`);
  await expect(page.getByText("Hidden (needs billing access)")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Organisation sections" })
    .getByRole("link", { name: "Support" })
    .click();
  await expect(page.getByText("does not include support access")).toBeVisible();
});

test("an unknown organisation shows a way back", async ({ page }) => {
  await page.goto("/platform/customers/20000000-0000-4000-8000-0000000000ff");
  await expect(page.getByText("Organisation not found")).toBeVisible();
  await page.getByRole("link", { name: "Back to organisations" }).click();
  await expect(page).toHaveURL(/\/platform\/customers$/);
});
