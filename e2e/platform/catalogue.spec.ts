import { expect, test, type Page } from "@playwright/test";

const industriesTable = (page: Page) =>
  page.getByRole("table", { name: "Industries", exact: true });
const reasonIn = (page: Page) =>
  page.getByRole("alertdialog").getByLabel("Reason (recorded in the audit log)");

test("industries list shows status, adoption and feature package", async ({ page }) => {
  await page.goto("/platform/industries");
  await expect(page.getByRole("heading", { name: "Industries", level: 1 })).toBeVisible();
  const retail = industriesTable(page).getByRole("row").filter({ hasText: "Retail" });
  await expect(retail).toContainText("Active");
  await expect(retail).toContainText("1 excluded");
  await expect(
    industriesTable(page).getByRole("row").filter({ hasText: "General business" }),
  ).toContainText("Every feature eligible");
  await page
    .getByRole("group", { name: "Industry status" })
    .getByRole("button", { name: /^Draft/ })
    .click();
  await expect(industriesTable(page).getByRole("row")).toHaveCount(2);
  await expect(industriesTable(page)).toContainText("Education");
});

test("dependency rules block an invalid package and a valid one is saved with audit", async ({
  page,
}) => {
  await page.goto("/platform/industries/education?tab=features");
  await page.getByLabel("Bank import eligible").uncheck();
  await expect(page.getByRole("alert").filter({ hasText: "break a dependency" })).toContainText(
    "Bank feeds requires Bank import",
  );
  await expect(page.getByRole("button", { name: "Review and save" })).toBeDisabled();
  await page.getByLabel("Bank feeds eligible").uncheck();
  await expect(page.getByRole("alert").filter({ hasText: "break a dependency" })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "2 unsaved changes" })).toBeVisible();
  await page.getByRole("button", { name: "Review and save" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Bank import: exclude");
  await reasonIn(page).fill("Schools do not use bank feeds");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save eligibility" }).click();
  await expect(page.getByText("Feature eligibility saved (2 changes).")).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("Schools do not use bank feeds")).toBeVisible();
  await expect(page.getByText("Bank feeds: excluded")).toBeVisible();
});

test("activating a draft industry asks for a reason and shows the new status", async ({ page }) => {
  await page.goto("/platform/industries/education");
  await page.getByRole("button", { name: "Activate" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Activate" }).click();
  await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText("reason");
  await reasonIn(page).fill("Education package ready");
  await page.getByRole("alertdialog").getByRole("button", { name: "Activate" }).click();
  await expect(page.getByText("Education is now active.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Deactivate" })).toBeVisible();
});

test("an industry in use cannot be deactivated and the refusal is shown", async ({ page }) => {
  await page.goto("/platform/industries/retail");
  await page.getByRole("button", { name: "Deactivate" }).click();
  await reasonIn(page).fill("Close retail");
  await page.getByRole("alertdialog").getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText(
    "Move every company out",
  );
});

test("a new industry gets a code from its name and opens its page", async ({ page }) => {
  await page.goto("/platform/industries");
  await page.getByRole("button", { name: "New industry" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Health clinics");
  await expect(dialog.getByLabel("Code")).toHaveValue("health_clinics");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("New vertical");
  await dialog.getByRole("button", { name: "Create industry" }).click();
  await expect(page).toHaveURL(/\/platform\/industries\/health_clinics$/);
  await expect(page.getByRole("heading", { name: "Health clinics", level: 1 })).toBeVisible();
});

test("general business cannot be restricted", async ({ page }) => {
  await page.goto("/platform/industries/general_business?tab=features");
  await expect(page.getByText("General business keeps every feature eligible")).toBeVisible();
  await expect(page.getByLabel("Bank import eligible")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Activate" })).toHaveCount(0);
});

test("read-only staff see industries without editing controls", async ({ page }) => {
  await page.goto("/platform/industries/education?tab=features&readonly=1");
  await expect(page.getByLabel("Bank import eligible")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Edit details" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review and save" })).toHaveCount(0);
});

test("feature catalogue filters in the URL and shows plans, industries and rollout", async ({
  page,
}) => {
  await page.goto("/platform/features");
  const table = page.getByRole("table", { name: "Features", exact: true });
  await expect(table.getByRole("row").filter({ hasText: "Point of sale" })).toContainText(
    "25% of organisations",
  );
  await expect(table.getByRole("row").filter({ hasText: "Inventory" })).toContainText("1");
  await page.getByLabel("Search features").fill("bank");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/q=bank/);
  await expect(table.getByRole("row")).toHaveCount(3);
  await page.reload();
  await expect(table.getByRole("row")).toHaveCount(3);
});

test("a feature page explains dependencies, plans and industries", async ({ page }) => {
  await page.goto("/platform/features/bank_feeds");
  await expect(page.getByRole("heading", { name: "Bank feeds", level: 1 })).toBeVisible();
  const deps = page.getByRole("region", { name: "Dependencies" });
  await expect(deps).toContainText("Needs");
  const plans = page.getByRole("table", { name: "Plans including this feature" });
  await expect(plans.getByRole("row").filter({ hasText: "Pro" })).toContainText("5");
  await expect(plans.getByRole("row").filter({ hasText: "Pro" })).toContainText(
    "Draft includes it (limit 10)",
  );
  await expect(plans.getByRole("row").filter({ hasText: "Standard" })).toContainText(
    "Not included",
  );
  await deps.getByRole("link", { name: "Bank import" }).click();
  await expect(page).toHaveURL(/\/platform\/features\/bank_import$/);
  await expect(
    page.getByRole("region", { name: "Dependencies" }).getByRole("link", { name: "Bank feeds" }),
  ).toBeVisible();
});

test("an unknown feature is explained, not blank", async ({ page }) => {
  await page.goto("/platform/features/not_a_feature");
  await expect(page.getByText("Feature not found")).toBeVisible();
});
