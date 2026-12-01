import { expect, test, type Page } from "@playwright/test";

const tabs = (page: Page) => page.getByRole("navigation", { name: "Promo code sections" });
const codes = (page: Page) => page.getByRole("table", { name: "Promo codes", exact: true });

test("promotions list shows discount, eligibility, dates, usage and status", async ({ page }) => {
  await page.goto("/platform/promotions");
  const spring = codes(page).getByRole("row").filter({ hasText: "SPRING10" });
  await expect(spring).toContainText("Active");
  await expect(spring).toContainText("10% off the first payment");
  await expect(spring).toContainText("2 of 100");
  await expect(spring).toContainText("1 in checkout");
  const winback = codes(page).getByRole("row").filter({ hasText: "WINBACK5" });
  await expect(winback).toContainText("Suspended");
  await expect(winback).toContainText("$5.00 off each payment for 3 months");
  await expect(winback).toContainText("Only Bloom Studio");
  await expect(codes(page).getByRole("row").filter({ hasText: "SUMMER25" })).toContainText(
    "Not turned on",
  );
  await page
    .getByRole("group", { name: "Promotion status" })
    .getByRole("button", { name: /^Suspended/ })
    .click();
  await expect(codes(page).getByRole("row")).toHaveCount(2);
});

test("a new code validates the discount and opens its record", async ({ page }) => {
  await page.goto("/platform/promotions");
  await page.getByRole("button", { name: "New promo code" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Code", { exact: true }).fill("launch-15");
  await dialog.getByLabel("Percentage (up to 50)").fill("75");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Launch campaign");
  await dialog.getByRole("button", { name: "Create code" }).click();
  await expect(dialog.getByRole("alert")).toContainText("between 0.01 and 50");
  await dialog.getByLabel("Percentage (up to 50)").fill("12.5");
  await dialog.getByLabel("Applies to").selectOption("repeating");
  await dialog.getByLabel("Months (1-36)").fill("6");
  await dialog.getByLabel("Countries (optional)").fill("GB, XX");
  await dialog.getByRole("button", { name: "Create code" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Unknown country code: XX");
  await dialog.getByLabel("Countries (optional)").fill("GB, IE");
  await dialog.getByLabel("Turn the code on now").check();
  await dialog.getByRole("button", { name: "Create code" }).click();
  await expect(page).toHaveURL(/\/platform\/promotions\/LAUNCH-15$/);
  await expect(page.getByText("12.5% off each payment for 6 months").first()).toBeVisible();
  await expect(page.getByText("Countries: GB, IE").first()).toBeVisible();
});

test("a used code keeps its discount terms but its dates can change", async ({ page }) => {
  await page.goto("/platform/promotions/SPRING10");
  await page.getByRole("button", { name: "Edit code" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("its discount cannot change")).toBeVisible();
  await expect(dialog.getByLabel("Percentage (up to 50)")).toBeDisabled();
  await dialog.getByLabel("Total redemptions (optional)").fill("200");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Extend the campaign");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("2 of 200").first()).toBeVisible();
});

test("staff suspend and resume a code with a reason", async ({ page }) => {
  await page.goto("/platform/promotions/SPRING10");
  await page.getByRole("button", { name: "Suspend" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Suspend" }).click();
  await expect(dialog.getByRole("alert")).toContainText("reason");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Leaked on a forum");
  await dialog.getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText(/Suspended .*: Leaked on a forum/)).toBeVisible();
  await page.getByRole("button", { name: "Turn on" }).click();
  await page
    .getByRole("alertdialog")
    .getByLabel("Reason (recorded in the audit log)")
    .fill("Rotated");
  await page.getByRole("alertdialog").getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("button", { name: "Suspend" })).toBeVisible();
  await tabs(page).getByRole("link", { name: "History", exact: true }).click();
  await expect(page.getByText("Leaked on a forum")).toBeVisible();
  await expect(page.getByText("Rotated")).toBeVisible();
});

test("an expired code explains why it cannot be turned on", async ({ page }) => {
  await page.goto("/platform/promotions/SUMMER25");
  await expect(page.getByRole("button", { name: "Turn on" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Turn on" })).toHaveAttribute("title", /Expired/);
});

test("eligibility is limited to industries and named businesses", async ({ page }) => {
  await page.goto("/platform/promotions/SPRING10?tab=eligibility");
  await page.getByLabel("Retail").check();
  await page.getByLabel("Find a business").fill("ce");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("button", { name: "Add Cedar Clinic" }).click();
  await expect(page.getByRole("list", { name: "Named businesses" })).toContainText("Cedar Clinic");
  await page.getByRole("button", { name: "Save eligibility" }).click();
  await expect(page.getByRole("alert")).toContainText("reason");
  await page.getByLabel("Reason (recorded in the audit log)").fill("Retail pilot");
  await page.getByRole("button", { name: "Save eligibility" }).click();
  await tabs(page).getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByText("Only Cedar Clinic · Industries: Retail").first()).toBeVisible();
});

test("redemptions and provider links are listed and Razorpay offers can be linked", async ({
  page,
}) => {
  await page.goto("/platform/promotions/SPRING10?tab=redemptions");
  const row = page.getByRole("table", { name: "Redemptions" }).getByRole("row").filter({
    hasText: "Acme Traders",
  });
  await expect(row).toContainText("Redeemed");
  await expect(row).toContainText("$2.90");
  await tabs(page).getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("list", { name: "Provider links" })).toContainText("co_spring10");
  const form = page.getByRole("form", { name: "Link a provider offer" });
  await form.getByLabel("Provider offer id").fill("offer_ABC123");
  await form.getByLabel("Reason for linking").fill("Razorpay test offer");
  await form.getByRole("button", { name: "Link offer" }).click();
  await expect(page.getByRole("list", { name: "Provider links" })).toContainText("offer_ABC123");
});

test("read-only staff see promotions without management actions", async ({ page }) => {
  await page.goto("/platform/promotions/SPRING10?tab=eligibility&viewonly=1");
  await expect(page.getByRole("button", { name: "Suspend" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit code" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save eligibility" })).toHaveCount(0);
  await expect(page.getByLabel("Retail")).toBeDisabled();
});
