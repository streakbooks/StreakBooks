import { expect, test } from "@playwright/test";

test("staff access shows roles, MFA status and warns about missing MFA", async ({ page }) => {
  await page.goto("/platform/access");
  const staff = page.getByRole("table", { name: "Platform staff" });
  await expect(staff.getByRole("row").filter({ hasText: "Priya Owner" })).toContainText("Verified");
  await expect(staff.getByRole("row").filter({ hasText: "Femi Finance" })).toContainText(
    "Not enrolled",
  );
  await expect(page.getByText("1 staff member has no verified MFA factor")).toBeVisible();
});

test("the permission matrix shows built-in and custom roles", async ({ page }) => {
  await page.goto("/platform/access?tab=roles");
  const matrix = page.getByRole("table", { name: "Permission matrix" });
  await expect(matrix.getByRole("columnheader", { name: /Finance/ })).toBeVisible();
  const approvals = matrix.getByRole("row").filter({ hasText: "approvals.manage" });
  await expect(approvals).toContainText("Privileged");
  await expect(approvals.getByLabel("Allowed")).toHaveCount(1);
});

test("an owner creates a role, assigns it and removes it with reasons", async ({ page }) => {
  await page.goto("/platform/access?tab=roles");
  await page.getByRole("button", { name: "New role" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("roles.manage")).toHaveCount(0);
  await dialog.getByLabel("Role name").fill("Approvals desk");
  await dialog.getByRole("checkbox", { name: /Approve or reject high-risk requests/ }).check();
  await dialog.getByRole("button", { name: "Save role" }).click();
  await expect(dialog.getByRole("alert")).toContainText("reason");
  await dialog.getByLabel("Reason (recorded in the audit log)").fill("Second-person approvals");
  await dialog.getByRole("button", { name: "Save role" }).click();
  await expect(dialog).toBeHidden();
  const header = page.getByRole("columnheader", { name: /Approvals desk/ });
  await expect(header).toBeVisible();
  const view = page.getByRole("table", { name: "Permission matrix" }).getByRole("row").filter({
    hasText: "approvals.view",
  });
  await expect(view.getByLabel("Allowed")).toHaveCount(3);

  await page
    .getByRole("navigation", { name: "Access sections" })
    .getByRole("link", { name: "Staff access" })
    .click();
  const femi = page
    .getByRole("table", { name: "Platform staff" })
    .getByRole("row")
    .filter({ hasText: "Femi Finance" });
  await femi.getByRole("button", { name: "Assign role" }).click();
  await page
    .getByRole("alertdialog")
    .getByLabel("Role", { exact: true })
    .selectOption({ label: "Approvals desk" });
  await page
    .getByRole("alertdialog")
    .getByLabel("Reason (recorded in the audit log)")
    .fill("Covering approvals");
  await page.getByRole("alertdialog").getByRole("button", { name: "Assign" }).click();
  await expect(femi).toContainText("Approvals desk");

  await femi.getByRole("button", { name: "Remove Approvals desk from Femi Finance" }).click();
  await page
    .getByRole("alertdialog")
    .getByLabel("Reason (recorded in the audit log)")
    .fill("Cover ended");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove role" }).click();
  await expect(femi).not.toContainText("Approvals desk");

  await page
    .getByRole("navigation", { name: "Access sections" })
    .getByRole("link", { name: "Access history" })
    .click();
  const history = page.getByRole("list", { name: "Access history" });
  await expect(history).toContainText("Cover ended");
  await expect(history).toContainText("Covering approvals");
});

test("non-owners can review access but not change it", async ({ page }) => {
  await page.goto("/platform/access?tab=roles&viewonly=1");
  await expect(page.getByRole("table", { name: "Permission matrix" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New role" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
});

test("the audit log filters, paginates and shows changes", async ({ page }) => {
  await page.goto("/platform/audit");
  await expect(page.getByText("55 entries · page 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("page 2 of 2")).toBeVisible();
  await page.getByLabel("Category").selectOption("security");
  const entries = page.getByRole("table", { name: "Audit entries" });
  await expect(entries.getByRole("row")).toHaveCount(2);
  await expect(entries).toContainText("Joined approvals desk");
  await entries.getByRole("button", { name: "Show changes" }).click();
  await expect(page.getByLabel("Changes for entry 100")).toContainText("Approvals desk");
  await page.reload();
  await expect(page.getByLabel("Category")).toHaveValue("security");

  await page.getByLabel("Category").selectOption("");
  await page.getByLabel("Staff member").fill("femi");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/actor=femi/);
  await expect(entries).not.toContainText("Priya Owner");
  await page.getByLabel("Action starts with").fill("nothing.");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("No audit entries match")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("55 entries · page 1 of 2")).toBeVisible();
});

test("a failed audit request shows a retryable error", async ({ page }) => {
  await page.goto("/platform/audit?auditfail=1");
  await expect(page.getByText("Could not load the audit log")).toBeVisible();
});
