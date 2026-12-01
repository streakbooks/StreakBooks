import { expect, test, type Page } from "@playwright/test";

const acme = "20000000-0000-4000-8000-0000000000a1";
const bloom = "20000000-0000-4000-8000-0000000000b1";
const addonsTable = (page: Page) => page.getByRole("table", { name: "Add-ons", exact: true });
const dialogReason = (page: Page) =>
  page.getByRole("alertdialog").getByLabel("Reason (recorded in the audit log)");

test("add-on list shows price, effect, availability and businesses", async ({ page }) => {
  await page.goto("/platform/addons");
  const invoices = addonsTable(page).getByRole("row").filter({ hasText: "Extra invoices" });
  await expect(invoices).toContainText("On sale");
  await expect(invoices).toContainText("$5.00");
  await expect(invoices).toContainText("Invoices per month: +100 per pack");
  await expect(invoices).toContainText("Growth");
  const sms = addonsTable(page).getByRole("row").filter({ hasText: "SMS credits" });
  await expect(sms).toContainText("Unlocks nothing yet");
  await page
    .getByRole("group", { name: "Add-on status" })
    .getByRole("button", { name: /^Retired/ })
    .click();
  await expect(page.getByText("No add-ons match")).toBeVisible();
});

test("an add-on on sale must unlock a feature", async ({ page }) => {
  await page.goto("/platform/addons");
  await page.getByRole("button", { name: "New add-on" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Payroll seats");
  await expect(dialog.getByLabel("Code")).toHaveValue("payroll_seats");
  await dialog.getByLabel("Status").selectOption("active");
  await dialog.getByLabel("Monthly price per unit").fill("4.50");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Launch payroll seats");
  await dialog.getByRole("button", { name: "Create add-on" }).click();
  await expect(dialog.getByRole("alert")).toContainText("at least one feature");

  await dialog.getByLabel("Add a feature").selectOption("projects");
  await dialog.getByRole("button", { name: "Add feature" }).click();
  await dialog.getByRole("button", { name: "Create add-on" }).click();
  await expect(page).toHaveURL(/\/platform\/addons\/payroll_seats$/);
  await expect(page.getByRole("heading", { name: "Payroll seats" })).toBeVisible();
  await expect(page.getByText("Unlocks Projects")).toBeVisible();
  await expect(page.getByText("$4.50", { exact: true })).toBeVisible();
});

test("money must be whole minor units and limit increases whole numbers", async ({ page }) => {
  await page.goto("/platform/addons/extra_invoices");
  await page.getByRole("button", { name: "Edit add-on" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Monthly price per unit").fill("5.555");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Reprice");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toContainText("monthly price");
  await dialog.getByLabel("Monthly price per unit").fill("6");
  await dialog.getByLabel("Limit increase for Invoices per month").fill("1.5");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog.getByRole("alert")).toContainText("whole number");
  await dialog.getByLabel("Limit increase for Invoices per month").fill("150");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Invoices per month: +150 per pack")).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("Add-on changed")).toBeVisible();
  await expect(page.getByText("Reprice")).toBeVisible();
});

test("a draft explains that it cannot be assigned", async ({ page }) => {
  await page.goto("/platform/addons/sms_credits");
  await expect(page.getByText("It cannot be assigned until it is put on sale.")).toBeVisible();
});

test("staff assign, resize and end an add-on from the subscription page", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${acme}?tab=addons`);
  const table = page.getByRole("table", { name: "Business add-ons" });
  await expect(table.getByRole("row").filter({ hasText: "Priority support" })).toContainText(
    "Active",
  );

  await page.getByRole("button", { name: "Add an add-on" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Add-on").selectOption("priority_support");
  await expect(dialog.getByText(/already has this add-on/)).toBeVisible();
  await dialog.getByLabel("Add-on").selectOption("retail_pos");
  await expect(dialog.getByText(/not available for the business's industry/)).toBeVisible();
  await dialog.getByLabel("Add-on").selectOption("extra_invoices");
  await dialog.getByLabel("Quantity").fill("2");
  await dialogReason(page).fill("Sales-assisted upgrade");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  const invoices = table.getByRole("row").filter({ hasText: "Extra invoices" });
  await expect(invoices).toContainText("2");
  await expect(invoices).toContainText("Sales-assisted upgrade");

  await invoices.getByRole("button", { name: "Change" }).click();
  await page.getByRole("alertdialog").getByLabel("Quantity").fill("9");
  await dialogReason(page).fill("Bigger pack");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText("between 1 and 5");
  await page.getByRole("alertdialog").getByLabel("Quantity").fill("3");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(invoices.getByRole("cell").nth(2)).toHaveText("3");

  await invoices.getByRole("button", { name: "End now" }).click();
  await dialogReason(page).fill("Customer downgraded");
  await page.getByRole("alertdialog").getByRole("button", { name: "End now" }).click();
  await expect(invoices).toContainText("Cancelled");
  await expect(invoices.getByRole("button", { name: "Change" })).toHaveCount(0);
});

test("an add-on is refused on an incompatible plan", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${bloom}?tab=addons`);
  await expect(page.getByText("Bloom Studio has never had an add-on.")).toBeVisible();
  await page.getByRole("button", { name: "Add an add-on" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Add-on").selectOption("extra_invoices");
  await expect(dialog.getByText(/not available on the business's plan/)).toBeVisible();
  await dialogReason(page).fill("Try anyway");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("not available on the business's plan");
});

test("view-only staff see add-ons without management actions", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${acme}?tab=addons&viewonly=1`);
  await expect(page.getByRole("table", { name: "Business add-ons" })).toContainText(
    "Priority support",
  );
  await expect(page.getByRole("button", { name: "Add an add-on" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "End now" })).toHaveCount(0);
});

test("add-on businesses link back to the subscription", async ({ page }) => {
  await page.goto("/platform/addons/priority_support?tab=customers");
  await page.getByRole("link", { name: "Acme Traders" }).click();
  await expect(page).toHaveURL(new RegExp(`/platform/subscriptions/${acme}\\?tab=addons`));
  await expect(page.getByRole("table", { name: "Business add-ons" })).toBeVisible();
});
