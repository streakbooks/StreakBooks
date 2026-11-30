import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Browser fixtures for Platform → Feature management. Server functions are in-memory stubs that
// parse payloads with the real schemas; database authorization is tested in Postgres suites.
type Call = { fn: string; data: Record<string, unknown> };
const calls = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __featureAdminCalls?: Call[] }).__featureAdminCalls ?? [],
  );

async function openTab(page: Page, name: string, query = "") {
  await page.goto(`/?flow=feature-admin${query}`);
  await page.getByRole("tab", { name, exact: true }).click();
}

async function pickVersion(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Plan version", exact: true }).click();
  await page.getByRole("option", { name: label }).click();
}

test("catalogue tab keeps search and filters working", async ({ page }) => {
  await page.goto("/?flow=feature-admin");
  await expect(page.getByRole("tab", { name: "Catalogue", exact: true })).toHaveAttribute(
    "data-state",
    "active",
  );
  await expect(page.getByRole("heading", { name: "Feature catalogue" })).toBeVisible();
  await page.getByRole("textbox", { name: "Search features" }).fill("zz-no-such-feature");
  await expect(page.getByText("No matching features")).toBeVisible();
});

test("draft edit blocks unmet dependencies and saves a valid change with a reason", async ({
  page,
}) => {
  await openTab(page, "Plan features");
  await pickVersion(page, "v4 · draft");
  await expect(page.getByRole("note")).toContainText("You drafted this version");
  await page.getByRole("switch", { name: "Bank feeds included" }).click();
  await expect(page.getByRole("alert")).toContainText("bank_feeds requires bank_import");
  await page.getByRole("textbox", { name: "Reason for this change" }).fill("Add live feeds");
  const save = page.getByRole("button", { name: "Save draft v4" });
  await expect(save).toBeDisabled();
  await page.getByRole("switch", { name: "Bank import included" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "2 unsaved changes" })).toBeVisible();
  await save.click();
  await expect(page.getByRole("status")).toContainText("Draft saved");
  const [call] = await calls(page);
  expect(call?.fn).toBe("updatePlanVersionFeatures");
  expect(call?.data).toMatchObject({
    versionId: "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d",
    reason: "Add live feeds",
    changes: [
      { featureKey: "bank_import", enabled: true, limit: null },
      { featureKey: "bank_feeds", enabled: true, limit: null },
    ],
  });
});

test("published versions are immutable and changes start a new draft", async ({ page }) => {
  await openTab(page, "Plan features");
  await pickVersion(page, "v3 · published");
  await expect(page.getByRole("note")).toContainText("Published versions are immutable");
  const limit = page.getByRole("textbox", { name: "Seats limit" });
  await limit.fill("2.5");
  await expect(page.getByText("Use a whole number.")).toBeVisible();
  await page.getByRole("textbox", { name: "Reason for this change" }).fill("More seats");
  const create = page.getByRole("button", { name: "Create draft with these changes" });
  await expect(create).toBeDisabled();
  await limit.fill("12");
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByRole("status")).toContainText("Draft created");
  const [call] = await calls(page);
  expect(call?.fn).toBe("draftPlanFeatures");
  expect(call?.data).toMatchObject({
    planCode: "pro",
    changes: [{ featureKey: "seats", enabled: true, limit: 12 }],
  });
});

test("change history shows the before and after of each feature", async ({ page }) => {
  await openTab(page, "Plan features");
  const history = page.getByRole("heading", { name: "Change history" }).locator("..");
  await expect(history).toContainText("Draft created");
  await expect(history).toContainText("On · limit 3 → On · limit 5");
});

test("read-only staff see plan features without edit controls", async ({ page }) => {
  await openTab(page, "Plan features", "&readonly=true");
  await expect(page.getByRole("switch", { name: "Seats included" })).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "Reason for this change" })).toHaveCount(0);
});

test("rollout edits validate per mode and send the expected current rollout", async ({ page }) => {
  await openTab(page, "Rollouts");
  await page.getByRole("button", { name: /Seats/ }).click();
  await expect(page.getByText("Current: 10% of organisations")).toBeVisible();
  const mode = page.getByRole("combobox", { name: "Rollout mode" });
  await expect(mode.locator("option")).toHaveText([
    "Everyone now",
    "Scheduled window",
    "Percentage of organisations",
    "Named organisations",
    "Internal organisations",
    "Organisations on a trial",
    "One region",
  ]);
  await mode.selectOption("region");
  await page.getByRole("textbox", { name: "Rollout reason" }).fill("India first");
  await expect(page.getByRole("alert")).toContainText("A two-letter target region is required.");
  await page.getByRole("textbox", { name: "Target region" }).fill("in");
  await page.getByRole("button", { name: "Save rollout" }).click();
  await expect(page.getByRole("status")).toContainText("Rollout saved");
  const [call] = await calls(page);
  expect(call?.data).toMatchObject({
    featureKey: "seats",
    mode: "region",
    targetRegion: "IN",
    percent: null,
    expectedCurrent: "a7b8c9d0-e1f2-4a3b-9c4d-5e6f7a8b9c0d",
    reason: "India first",
  });
});

test("kill switches are shown but only managed through approvals", async ({ page }) => {
  await openTab(page, "Rollouts");
  await page.getByRole("button", { name: /Bank feeds/ }).click();
  const note = page.getByRole("note");
  await expect(note).toContainText("A global kill switch is active");
  await expect(note.getByRole("link", { name: "platform approvals" })).toHaveAttribute(
    "href",
    /section=approvals/,
  );
  const modes = await page
    .getByRole("combobox", { name: "Rollout mode" })
    .locator("option")
    .allTextContents();
  expect(modes.some((label) => /kill/i.test(label))).toBe(false);
});

test("a stale rollout edit explains the conflict instead of overwriting", async ({ page }) => {
  await openTab(page, "Rollouts", "&stale=true");
  await page.getByRole("button", { name: /Seats/ }).click();
  await page.getByRole("textbox", { name: "Rollout reason" }).fill("Raise to half");
  await page.getByRole("textbox", { name: "Rollout percentage" }).fill("50");
  await page.getByRole("button", { name: "Save rollout" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this rollout");
});

test("read-only staff cannot change rollouts", async ({ page }) => {
  await openTab(page, "Rollouts", "&readonly=true");
  await page.getByRole("button", { name: /Seats/ }).click();
  await expect(page.getByRole("button", { name: "Save rollout" })).toHaveCount(0);
  await expect(page.getByText("Changing them needs the features.manage permission.")).toBeVisible();
});

for (const width of [375, 1280]) {
  test(`feature management stays within the viewport at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of ["Plan features", "Rollouts"]) {
      await openTab(page, tab);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${tab} at ${width}px`).toBeLessThanOrEqual(1);
    }
  });
}

test("plan features and rollouts have no serious WCAG axe violations", async ({ page }) => {
  for (const tab of ["Plan features", "Rollouts"]) {
    await openTab(page, tab);
    if (tab === "Rollouts") await page.getByRole("button", { name: /Seats/ }).click();
    const results = await new AxeBuilder({ page })
      .include('[role="tabpanel"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations, tab).toEqual([]);
  }
});
