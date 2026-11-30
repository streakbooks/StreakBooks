import { expect, test } from "@playwright/test";

const sidebar = (page: import("@playwright/test").Page) =>
  page.getByRole("navigation", { name: "Platform navigation", exact: true });

test("sidebar lists one entry per admin area and opens the first page", async ({ page }) => {
  await page.goto("/platform?section=overview");
  const nav = sidebar(page);
  for (const label of [
    "Overview",
    "Product configuration",
    "Plans and pricing",
    "Subscriptions",
    "Customers",
    "Entitlements and access",
    "Billing and payments",
    "Analytics",
    "Operations",
    "Settings and audit",
  ]) {
    await expect(nav.getByRole("link", { name: label, exact: true })).toBeVisible();
  }
  await nav.getByRole("link", { name: "Plans and pricing", exact: true }).click();
  await expect(page).toHaveURL(/\/platform\/plans$/);
  await expect(page.getByRole("heading", { name: "Plans", level: 1 })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Plans and pricing", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("area tabs are native links that survive reload and Back", async ({ page }) => {
  await page.goto("/platform/billing?view=pricing");
  const tabs = page.getByRole("navigation", { name: "Plans and pricing pages", exact: true });
  await tabs.getByRole("link", { name: "Partner programmes", exact: true }).click();
  await expect(page.getByText("Billing console: partners")).toBeVisible();
  await page.reload();
  await expect(tabs.getByRole("link", { name: "Partner programmes", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goBack();
  await expect(page.getByText("Billing console: pricing")).toBeVisible();
});

test("pages from other workspaces stay inside their own area", async ({ page }) => {
  await page.goto("/platform?section=businesses");
  const tabs = page.getByRole("navigation", { name: "Customers pages", exact: true });
  await tabs.getByRole("link", { name: "Service cases", exact: true }).click();
  await expect(page).toHaveURL(/\/platform\/operations\?module=cases$/);
  await expect(sidebar(page).getByRole("link", { name: "Customers", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(tabs.getByRole("link", { name: "Service cases", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("unknown billing views open plans and prices", async ({ page }) => {
  await page.goto("/platform/billing?view=../../journals");
  await expect(page.getByText("Billing console: pricing")).toBeVisible();
});

test("navigation offers only the pages a role can open", async ({ page }) => {
  await page.goto("/platform?readonly=1&section=support");
  const nav = sidebar(page);
  await expect(nav.getByRole("link")).toHaveText(["Customers", "Operations"]);
  await expect(page.getByRole("link", { name: "Plans and pricing", exact: true })).toHaveCount(0);
});
