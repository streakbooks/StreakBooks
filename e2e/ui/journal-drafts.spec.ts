import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Deterministic UI fixture (e2e/ui/journal-drafts-functions.ts). Database rules — numbering,
// idempotency, periods, permissions and isolation — are in tests/integration/journal-drafts-security.sql.

const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __draftCalls: string[] }).__draftCalls);

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test(`Drafts list shows totals and balance status at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/accounting/journal-drafts");
    const table = page.getByRole("table", { name: "Journal drafts" });
    await expect(
      table.getByRole("link", { name: "Accrue November rent", exact: true }),
    ).toHaveAttribute("href", "/accounting/journals/drafts/draft-one");
    await expect(table.getByText("Out of balance")).toBeVisible();
    await expect(table.getByText("ACC-11")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const axe = await new AxeBuilder({ page }).analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });
}

test("Draft search narrows the list and explains an empty result", async ({ page }) => {
  await page.goto("/accounting/journal-drafts");
  await page.getByLabel("Search drafts").fill("payroll");
  await expect(page.getByText("No drafts match this search.")).toBeVisible();
  await page.getByLabel("Search drafts").fill("acc-11");
  await expect(page.getByRole("link", { name: "Accrue November rent", exact: true })).toBeVisible();
});

test("Deleting a draft needs confirmation", async ({ page }) => {
  await page.goto("/accounting/journal-drafts");
  await page.getByRole("button", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Delete this draft?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await calls(page)).toEqual([]);
  await page.getByRole("button", { name: "Delete" }).click();
  const confirmDelete = dialog.getByRole("button", { name: "Delete draft" });
  await expect(dialog).toBeVisible();
  await expect(confirmDelete).toBeVisible();
  await confirmDelete.click();
  await expect(page.getByText("No saved drafts.")).toBeVisible();
  expect(await calls(page)).toEqual(["delete:draft-one"]);
});

test("Read-only members can open drafts but not change them", async ({ page }) => {
  await page.goto("/accounting/journal-drafts?readonly=true");
  await expect(page.getByRole("link", { name: /Open draft/ })).toBeVisible();
  for (const name of ["Duplicate", "Delete"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
});

test("Duplicating a draft opens the copy", async ({ page }) => {
  await page.goto("/accounting/journal-drafts");
  await page.getByRole("button", { name: "Duplicate" }).click();
  await expect(page).toHaveURL(/\/accounting\/journals\/drafts\/draft-2$/);
  expect(await calls(page)).toEqual(["duplicate:draft-one"]);
});

test("A saved draft loads, balances, and posts only after confirmation", async ({ page }) => {
  await page.goto("/accounting/journals/drafts/draft-one");
  await expect(page.getByLabel("Reference (optional)")).toHaveValue("ACC-11");
  await expect(page.getByLabel("Narration")).toHaveValue("Accrue November rent");
  await expect(page.getByText("Out of balance").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Post journal" })).toBeDisabled();

  await page.getByLabel("Line 2 credit").fill("1200.00");
  await expect(page.getByText("Balanced").first()).toBeVisible();
  await page.getByRole("button", { name: "Post journal" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Post 2 journal lines");
  await expect(dialog).toContainText("cannot be edited afterwards");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await calls(page)).toEqual([]);

  await page.getByRole("button", { name: "Post journal" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Post journal" }).click();
  await expect(page).toHaveURL(/tab=journals&journal=journal-42/);
  // The current edits are saved with the version that was loaded, then that version is posted.
  expect(await calls(page)).toEqual(["save:draft-one:2:2", "post:draft-one:3"]);
});

test("Saving a new journal as a draft posts nothing and opens the draft", async ({ page }) => {
  await page.goto("/accounting/journals/new");
  await page.getByLabel("Narration").fill("Prepayment review");
  await page.getByLabel("Reference (optional)").fill("PRE-1");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/accounting\/journals\/drafts\/draft-\d+$/);
  const recorded = await calls(page);
  expect(recorded).toHaveLength(1);
  expect(recorded[0]).toMatch(/^save:new:-:0$/);
});

test("A draft that cannot load shows an error, not an empty editor", async ({ page }) => {
  await page.goto("/accounting/journals/drafts/missing");
  await expect(page.getByText("Could not load this draft")).toBeVisible();
});
