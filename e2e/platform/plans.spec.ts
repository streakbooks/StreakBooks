import { expect, test, type Page } from "@playwright/test";

const dialogReason = (page: Page) =>
  page.getByRole("alertdialog").getByLabel("Reason (recorded in the audit log)");
const plansTable = (page: Page) => page.getByRole("table", { name: "Plans", exact: true });

test("plans list shows status, prices, trials, subscribers and versions", async ({ page }) => {
  await page.goto("/platform/plans");
  const pro = plansTable(page).getByRole("row").filter({ hasText: "Pro" });
  await expect(pro).toContainText("On sale");
  await expect(pro).toContainText("$30.00");
  await expect(pro).toContainText("Live v2");
  await expect(pro).toContainText("Draft v3");
  await expect(pro).toContainText("2");
  await page
    .getByRole("group", { name: "Plan status" })
    .getByRole("button", { name: /^Not yet published/ })
    .click();
  await expect(page.getByText("No plans match")).toBeVisible();
});

test("plans on sale can be compared side by side", async ({ page }) => {
  await page.goto("/platform/plans?view=compare");
  const table = page.getByRole("table", { name: "Plan comparison" });
  await expect(table.getByRole("columnheader", { name: /Pro/ })).toContainText("$30.00/mo");
  const feeds = table.getByRole("row").filter({ hasText: "Bank feeds" });
  await expect(feeds.getByRole("cell").nth(2)).toHaveText("5");
  await expect(feeds.getByLabel("Not included")).toHaveCount(1);
});

test("a new plan starts hidden as a draft that its author cannot publish", async ({ page }) => {
  await page.goto("/platform/plans");
  await page.getByRole("button", { name: "New plan" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Growth Plus");
  await expect(dialog.getByLabel("Code")).toHaveValue("growth_plus");
  await dialog.getByLabel("Monthly price").fill("29");
  await dialog.getByLabel("Yearly price (optional)").fill("290.50");
  await dialog.getByLabel("Copy features from").selectOption("standard");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Launch Growth Plus");
  await dialog.getByRole("button", { name: "Create plan" }).click();
  await expect(page).toHaveURL(/\/platform\/plans\/growth_plus$/);
  await expect(page.getByRole("heading", { name: "Growth Plus", level: 1 })).toBeVisible();
  await expect(page.getByText("Not yet published").first()).toBeVisible();
  await expect(page.getByText("$290.50", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Versions and history" }).click();
  await expect(page.getByRole("button", { name: "Publish v1" })).toBeDisabled();
  await expect(
    page.getByText("Another platform owner must publish a version you drafted."),
  ).toBeVisible();
  await expect(page.getByText("Plan created", { exact: true })).toBeVisible();
});

test("money is validated before it is sent", async ({ page }) => {
  await page.goto("/platform/plans");
  await page.getByRole("button", { name: "New plan" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Bad Price");
  await dialog.getByLabel("Monthly price").fill("12.345");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Try");
  await dialog.getByRole("button", { name: "Create plan" }).click();
  await expect(dialog.getByRole("alert")).toContainText("monthly USD price");
});

test("feature assignment shows the effect and saves to a new draft", async ({ page }) => {
  await page.goto("/platform/plans/standard?tab=features");
  await page.getByLabel("Bank feeds included").check();
  await expect(page.getByRole("region", { name: "Effect for new subscribers" })).toContainText(
    "+ Bank feeds",
  );
  await page.getByLabel("Bank feeds limit").fill("3");
  await expect(
    page.getByRole("status").filter({ hasText: "No dependency problems" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save to draft" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Bank feeds: include (limit 3)");
  await dialogReason(page).fill("Add feeds to Standard");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save to draft" }).click();
  await expect(page.getByText(/Saved to a new draft version/)).toBeVisible();
  await page.getByRole("link", { name: "Versions and history" }).click();
  await expect(page.getByText("Against live: +1 features")).toBeVisible();
});

test("missing required features are shown and the server refusal is kept", async ({ page }) => {
  await page.goto("/platform/plans/standard?tab=features");
  await page.getByLabel("Bank import included").uncheck();
  await page.getByLabel("Bank feeds included").check();
  await expect(
    page.getByRole("alert").filter({ hasText: "Bank feeds needs Bank import" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Save to draft" }).click();
  await dialogReason(page).fill("Try a broken plan");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save to draft" }).click();
  await expect(page.getByRole("alertdialog").getByRole("alert")).toContainText(
    "break a dependency",
  );
});

test("an owner publishes another owner's draft and can roll back", async ({ page }) => {
  await page.goto("/platform/plans/pro?tab=versions");
  await page.getByRole("button", { name: "Publish v3" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("$35.00/mo");
  await dialogReason(page).fill("Price rise for 2027");
  await dialog.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("v3 is live for new subscribers.")).toBeVisible();
  await page.getByRole("button", { name: "Roll back to v2" }).click();
  await dialogReason(page).fill("Customer feedback");
  await page.getByRole("alertdialog").getByRole("button", { name: "Roll back" }).click();
  await expect(
    page.getByText("The previous version is live again for new subscribers."),
  ).toBeVisible();
});

test("pricing shows live country prices and edits the price book input", async ({ page }) => {
  await page.goto("/platform/plans/pro?tab=pricing");
  const live = page.getByRole("table", { name: "Live prices" });
  await expect(live.getByRole("row").filter({ hasText: "India" })).toContainText("₹999.00");
  await page.getByRole("button", { name: "Edit monthly base" }).click();
  await page.getByRole("alertdialog").getByLabel("Amount in USD").fill("32");
  await dialogReason(page).fill("New base price");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save price" }).click();
  await expect(page.getByText(/Base price saved/)).toBeVisible();
  await expect(page.getByRole("table", { name: "Price inputs" })).toContainText("$32.00");
  await page.getByRole("button", { name: "Generate draft prices" }).click();
  await dialogReason(page).fill("Build 2027 prices");
  await page.getByRole("alertdialog").getByRole("button", { name: "Generate" }).click();
  await expect(page.getByText(/Draft prices created/)).toBeVisible();
});

test("industries show what each one receives from the plan", async ({ page }) => {
  await page.goto("/platform/plans/pro?tab=industries");
  const retail = page
    .getByRole("table", { name: "Industry fit" })
    .getByRole("row")
    .filter({ hasText: "Retail" });
  await expect(retail).toContainText("Inventory");
  await expect(retail).toContainText("2 of 3");
});

test("an unpublished plan cannot be made public and finance cannot publish", async ({ page }) => {
  await page.goto("/platform/plans/pro?tab=versions&finance=1");
  await expect(page.getByRole("button", { name: "Publish v3" })).toBeDisabled();
  await expect(page.getByText("Only a platform owner can publish.")).toBeVisible();
});

test("read-only staff see plans without editing controls", async ({ page }) => {
  await page.goto("/platform/plans/standard?tab=features&readonly=1");
  await expect(page.getByLabel("Bank import included")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Edit plan" })).toHaveCount(0);
  await page.goto("/platform/plans?readonly=1");
  await expect(page.getByRole("button", { name: "New plan" })).toHaveCount(0);
});
