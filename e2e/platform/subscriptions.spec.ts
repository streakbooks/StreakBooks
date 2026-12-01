import { expect, test, type Page } from "@playwright/test";

const acme = "20000000-0000-4000-8000-0000000000a1";
const bloom = "20000000-0000-4000-8000-0000000000b1";
const cedar = "20000000-0000-4000-8000-0000000000c1";
const table = (page: Page) => page.getByRole("table", { name: "Subscriptions", exact: true });

test("lists subscriptions with renewal, price, payment and provider", async ({ page }) => {
  await page.goto("/platform/subscriptions");
  await expect(page.getByRole("heading", { name: "Subscriptions", level: 1 })).toBeVisible();
  const acmeRow = table(page).getByRole("row").filter({ hasText: "Acme Traders" });
  await expect(acmeRow).toContainText("Growth");
  await expect(acmeRow).toContainText("Active");
  await expect(acmeRow).toContainText("£30.00 / mo");
  await expect(acmeRow).toContainText("Succeeded");
  await expect(acmeRow).toContainText("sub_acme_123");
  await expect(page.getByRole("status").filter({ hasText: "Showing 1–2 of 3" })).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Platform navigation", exact: true })
      .getByRole("link", { name: "Subscriptions", exact: true }),
  ).toHaveAttribute("aria-current", "page");
});

test("status, search and pagination live in the URL and survive reload", async ({ page }) => {
  await page.goto("/platform/subscriptions");
  await page
    .getByRole("navigation", { name: "Subscription status", exact: true })
    .getByRole("link", { name: /^Trial/ })
    .click();
  await expect(page).toHaveURL(/status=trialing/);
  await expect(table(page).getByRole("row")).toHaveCount(2);
  await expect(table(page)).toContainText("Bloom Studio");
  await page.reload();
  await expect(table(page)).toContainText("Bloom Studio");
  await page.goBack();
  await expect(page.getByRole("status").filter({ hasText: "of 3" })).toBeVisible();

  await page.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByRole("status").filter({ hasText: "Showing 3–3 of 3" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();

  await page.getByLabel("Search subscriptions").fill("cedar");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/q=cedar/);
  await expect(page).not.toHaveURL(/page=/);
  await expect(table(page)).toContainText("Cedar Clinic");
  await expect(table(page)).not.toContainText("Acme Traders");
});

test("sorting by customer toggles direction and announces it", async ({ page }) => {
  await page.goto("/platform/subscriptions");
  await page.getByRole("button", { name: "Customer" }).click();
  await expect(page).toHaveURL(/sort=company&dir=asc/);
  await expect(page.getByRole("columnheader", { name: "Customer" })).toHaveAttribute(
    "aria-sort",
    "ascending",
  );
  await expect(table(page).getByRole("row").nth(1)).toContainText("Acme Traders");
  await page.getByRole("button", { name: "Customer" }).click();
  await expect(page).toHaveURL(/dir=desc/);
  await expect(table(page).getByRole("row").nth(1)).toContainText("Cedar Clinic");
});

test("filters with no match explain themselves and can be cleared", async ({ page }) => {
  await page.goto("/platform/subscriptions?q=nobody");
  await expect(page.getByText("No subscriptions match these filters")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page).not.toHaveURL(/q=/);
  await expect(table(page)).toContainText("Acme Traders");
});

test("a list failure is an error with retry, not an empty list", async ({ page }) => {
  await page.goto("/platform/subscriptions?listerror=1");
  await expect(page.getByRole("alert")).toContainText("Could not load subscriptions");
  await expect(page.getByText("No customer subscriptions yet")).toHaveCount(0);
});

test("a customer opens a detail page with plan, renewal and billing history", async ({ page }) => {
  await page.goto("/platform/subscriptions");
  await table(page).getByRole("link", { name: "Acme Traders" }).click();
  await expect(page).toHaveURL(new RegExp(`/platform/subscriptions/${acme}$`));
  await expect(page.getByRole("heading", { name: "Acme Traders", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Subscriptions");
  await expect(page.getByText("Plan and price")).toBeVisible();
  await expect(
    page.getByText(/Renewals and\s+payments follow verified provider webhooks/),
  ).toBeVisible();
  // Card subscriptions cannot be suspended or have trials changed from the console.
  await expect(page.getByRole("button", { name: "Suspend" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Extend trial" })).toHaveCount(0);

  await page.getByRole("link", { name: "Payments and invoices" }).click();
  await expect(page).toHaveURL(/tab=billing/);
  await expect(page.getByRole("table", { name: "Payments", exact: true })).toContainText("£30.00");
  await expect(page.getByRole("table", { name: "Invoices", exact: true })).toContainText(
    "SB-2026-0001",
  );
  await expect(page.getByText("invoice.paid")).toBeVisible();

  await page.getByRole("link", { name: "Entitlements and usage" }).click();
  const access = page.getByRole("table", { name: "Effective feature access", exact: true });
  await expect(access.getByRole("row").filter({ hasText: "Invoices per month" })).toContainText(
    "180",
  );
});

test("extending a trial needs a reason and shows the server's new end date", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${bloom}`);
  await page.getByRole("button", { name: "Extend trial" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Add days").fill("7");
  await dialog.getByRole("button", { name: "Extend trial" }).click();
  await expect(dialog.getByRole("alert")).toContainText("reason of at least 3 characters");
  await dialog
    .getByLabel("Reason (recorded in the audit log)")
    .fill("Customer asked for more time");
  await dialog.getByRole("button", { name: "Extend trial" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(/Trial now ends/)).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("Customer asked for more time").first()).toBeVisible();
});

test("a refused action keeps the dialog open and never shows success", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${bloom}?actionerror=1`);
  await page.getByRole("button", { name: "Extend trial" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Try to extend");
  await dialog.getByRole("button", { name: "Extend trial" }).click();
  await expect(dialog.getByRole("alert")).toContainText("disabled by trial policy");
  await expect(page.getByText(/Trial now ends/)).toHaveCount(0);
});

test("suspending and reactivating follow the confirmed result", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${bloom}`);
  await page.getByRole("button", { name: "Suspend" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Chargeback investigation");
  await dialog.getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText("Subscription suspended.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reactivate" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Suspend" })).toHaveCount(0);

  await page.goto(`/platform/subscriptions/${cedar}`);
  await page.getByRole("button", { name: "Reactivate" }).click();
  await page
    .getByRole("alertdialog")
    .getByLabel("Reason (recorded in the audit log)")
    .fill("Investigation closed");
  await page.getByRole("alertdialog").getByRole("button", { name: "Reactivate" }).click();
  await expect(page.getByText("Subscription reactivated.")).toBeVisible();
});

test("complimentary access on a paid provider subscription requires acknowledgement", async ({
  page,
}) => {
  await page.goto(`/platform/subscriptions/${acme}`);
  await page.getByRole("button", { name: "Grant complimentary access" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Lifetime access (no end date)").check();
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Partner agreement");
  await dialog.getByRole("button", { name: "Grant access" }).click();
  await expect(dialog.getByRole("alert")).toContainText("provider subscription keeps charging");
  await dialog.getByRole("checkbox", { name: /paid Stripe or Razorpay subscription/ }).check();
  await dialog.getByRole("button", { name: "Grant access" }).click();
  await expect(page.getByText(/Lifetime complimentary access granted/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Revoke complimentary access" })).toBeVisible();
});

test("roles without billing.manage see the record without actions or money", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${acme}?viewonly=1`);
  await expect(page.getByRole("heading", { name: "Acme Traders", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Grant complimentary access" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Override a limit" })).toHaveCount(0);
  await page.getByRole("link", { name: "Payments and invoices" }).click();
  await expect(page.getByText("Billing details need billing access")).toBeVisible();
});

test("the subscription list fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/platform/subscriptions");
  await expect(table(page)).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
  ).toBe(true);
});

test("staff cancel a Stripe subscription at period end and can withdraw it", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${acme}`);
  await page.getByRole("button", { name: "Cancel subscription" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByRole("radio")).toHaveCount(1);
  await expect(dialog.getByText(/Stripe is asked to cancel at the period end first/)).toBeVisible();
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Customer emailed support");
  await dialog.getByRole("button", { name: "Cancel subscription" }).click();
  await expect(page.getByText(/Cancellation scheduled for .*Stripe confirmed it\./)).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Cancellation scheduled. Access ends on" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel subscription" })).toHaveCount(0);

  await page.getByRole("button", { name: "Withdraw cancellation" }).click();
  await page
    .getByRole("alertdialog")
    .getByLabel("Reason (recorded in the audit log)")
    .fill("Customer changed their mind");
  await page.getByRole("alertdialog").getByRole("button", { name: "Keep subscription" }).click();
  await expect(page.getByText("Cancellation withdrawn. The subscription continues.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel subscription" })).toBeVisible();
});

test("Razorpay cancellations warn that they are final and cannot be withdrawn", async ({
  page,
}) => {
  await page.goto(`/platform/subscriptions/${acme}?razorpay=1`);
  await page.getByRole("button", { name: "Cancel subscription" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText(/cannot be undone/)).toBeVisible();
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Business closed");
  await dialog.getByRole("button", { name: "Cancel subscription" }).click();
  await expect(page.getByText(/Razorpay confirmed it\./)).toBeVisible();
  await expect(page.getByText(/Razorpay cancellations cannot be withdrawn/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw cancellation" })).toHaveCount(0);
});

test("a provider refusal leaves the subscription unchanged", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${acme}?providererror=1`);
  await page.getByRole("button", { name: "Cancel subscription" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Customer emailed support");
  await dialog.getByRole("button", { name: "Cancel subscription" }).click();
  await expect(dialog.getByRole("alert")).toContainText("did not cancel the subscription");
  await expect(page.getByText(/Cancellation scheduled for/)).toHaveCount(0);
});

test("a no-card trial changes plan from the price book and can end now", async ({ page }) => {
  await page.goto(`/platform/subscriptions/${bloom}`);
  await page.getByRole("button", { name: "Change plan" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByLabel("New plan").getByRole("option")).toHaveText(["Starter", "Growth"]);
  await dialog.getByLabel("New plan").selectOption("growth");
  await dialog.getByLabel("Billing period").selectOption("year");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Sales-assisted trial");
  await dialog.getByRole("button", { name: "Change plan" }).click();
  await expect(page.getByText(/Trial moved to Growth, yearly at/)).toBeVisible();

  await page.getByRole("button", { name: "Cancel subscription" }).click();
  const cancel = page.getByRole("alertdialog");
  await cancel.getByRole("radio", { name: /Now\./ }).check();
  await cancel.getByLabel("Reason (recorded in the audit log)").fill("Duplicate organisation");
  await cancel.getByRole("button", { name: "Cancel subscription" }).click();
  await expect(page.getByText("Subscription cancelled.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start trial" })).toBeVisible();
});
