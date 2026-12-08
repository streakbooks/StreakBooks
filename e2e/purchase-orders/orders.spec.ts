import { expect, test } from "@playwright/test";

test("requester submits a draft and cannot approve their own order", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "PO-0042" })).toBeVisible();
  await page.screenshot({ path: "work/po-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Submit for approval", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Comment (optional)").fill("Required for the office");
  await dialog.getByRole("button", { name: "Submit for approval", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Another authorised user must review your order.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve order", exact: true })).toHaveCount(0);
});

test("reviewer approves a submitted order", async ({ page }) => {
  await page.goto("/?state=pending&role=reviewer");
  await page.getByRole("button", { name: "Approve order", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Approve order", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("button", { name: "Mark as sent", exact: true })).toBeVisible();
});

test("receiving preserves order currency and exposes billable goods", async ({ page }) => {
  await page.goto("/?state=sent");
  await expect(page.getByText("Delivery overdue", { exact: true })).toBeVisible();
  await expect(page.getByText("Total (USD)", { exact: true })).toBeVisible();
  await expect(page.getByText("$100.00", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Record receipt", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Delivery / receipt reference").fill("DN-42");
  await dialog.locator('input[inputmode="decimal"]').fill("4");
  await dialog.getByRole("button", { name: "Record receipt", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("DN-42").first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Bill received goods", exact: true }),
  ).toBeVisible();
});

test("supplier confirmation captures line quantities, dates and activity", async ({ page }) => {
  await page.goto("/?state=sent");
  await page.getByRole("button", { name: "Record supplier confirmation", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Supplier confirmation reference").fill("ACK-PO-42");
  await dialog.getByLabel("Office chairs confirmed quantity").fill("8");
  await dialog.getByLabel("Office chairs promised delivery date").fill("2026-12-20");
  await dialog.getByRole("button", { name: "Record confirmation", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Supplier confirmation · ACK-PO-42/)).toBeVisible();
  await expect(page.getByText("Office chairs: 8 confirmed · due 2026-12-20")).toBeVisible();
});

test("four-way receipt inspection records accepted and rejected quantities", async ({ page }) => {
  await page.goto("/?state=sent&role=reviewer&fourway=on");
  await page.getByRole("button", { name: "Record receipt", exact: true }).first().click();
  const receiptDialog = page.getByRole("dialog");
  await receiptDialog.locator('input[inputmode="decimal"]').fill("1");
  await receiptDialog.getByRole("button", { name: "Record receipt", exact: true }).click();
  await expect(receiptDialog).toBeHidden();
  await page.getByRole("button", { name: "Inspect quality" }).click();
  const inspectionDialog = page.getByRole("dialog");
  await inspectionDialog.locator('input[inputmode="decimal"]').fill("0.5");
  await inspectionDialog.getByRole("button", { name: "Record inspection" }).click();
  await expect(inspectionDialog).toBeHidden();
  await expect(page.getByText(/0\.5 accepted, 0\.5 rejected/)).toBeVisible();
});

test("viewer has no mutation controls and mobile layout contains horizontal tables", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?state=sent&role=viewer");
  await expect(page.getByRole("heading", { name: "PO-0042" })).toBeVisible();
  for (const name of [
    "Record receipt",
    "Bill received goods",
    "Duplicate as draft",
    "Delivery & terms",
  ])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: "work/po-mobile.png", fullPage: true });
});

test("command palette follows keyboard navigation and hides unauthorised create actions", async ({
  page,
}) => {
  await page.goto("/?role=maker");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog");
  await expect(palette).toBeVisible();
  await palette.getByRole("combobox").fill("purchase bill");
  const billAction = palette.getByRole("option", { name: /New Bill/ });
  await expect(billAction).toBeVisible();
  for (let index = 0; index < 12; index++) {
    if ((await billAction.getAttribute("aria-selected")) === "true") break;
    await page.keyboard.press("ArrowDown");
  }
  await expect(billAction).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.destination))
    .toContain("/purchases/bills/new");

  await page.goto("/?role=viewer");
  await page.keyboard.press("Control+k");
  const viewerPalette = page.getByRole("dialog");
  await viewerPalette.getByRole("combobox").fill("purchase bill");
  await expect(viewerPalette.getByRole("option", { name: /New Bill/ })).toHaveCount(0);
});

test("purchase request commands follow company configuration and draft permission", async ({
  page,
}) => {
  for (const [query, list, create] of [
    ["role=maker", 1, 1],
    ["role=reader", 1, 0],
    ["role=maker&requests=off", 0, 0],
  ] as const) {
    await page.goto("/?" + query);
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog");
    const input = dialog.getByRole("combobox");
    await input.fill("purchase orders");
    await expect(dialog.getByRole("option", { name: /Purchase orders/i }).first()).toBeVisible();
    await input.fill("purchase request");
    await expect(dialog.getByRole("option", { name: /Purchase requests/i })).toHaveCount(list);
    await expect(dialog.getByRole("option", { name: /New Purchase requisition/i })).toHaveCount(
      create,
    );
  }
});
test("receiving queues respect inspection settings and open the source order", async ({ page }) => {
  await page.goto("/?list=1&fourway=on&role=reader");
  await expect(page.getByText("1 outstanding line")).toBeVisible();
  await expect(page.getByText("1 awaiting inspection")).toBeVisible();
  await page.getByRole("combobox", { name: "Order status" }).click();
  await page.getByRole("option", { name: "Awaiting inspection" }).click();
  await expect(page.getByRole("link", { name: "PO-Queue" })).toHaveAttribute(
    "href",
    "/purchases/orders/order",
  );
  await page.getByRole("combobox", { name: "Order status" }).click();
  await page.getByRole("option", { name: "Ready to bill" }).click();
  await expect(page.getByText("No orders match these filters.")).toBeVisible();
  await page.goto("/?list=1&role=reader");
  await page.getByRole("combobox", { name: "Order status" }).click();
  await expect(page.getByRole("option", { name: "Outstanding deliveries" })).toBeVisible();
  await expect(page.getByRole("option", { name: "Awaiting inspection" })).toHaveCount(0);
});
test("queue links support keyboard selection, reload, history and disabled policies", async ({
  page,
}) => {
  await page.goto("/?list=1&fourway=on&role=reader");
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").fill("awaiting inspection");
  await expect(dialog.getByRole("option", { name: /Awaiting inspection/i })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => document.body.dataset.destination))
    .toContain('"queue":"inspection"');
  await page.goto("/?list=1&fourway=on&queue=inspection");
  const status = page.getByRole("combobox", { name: "Order status" });
  await expect(status).toHaveText("Awaiting inspection");
  await status.click();
  await page.getByRole("option", { name: "Outstanding deliveries" }).click();
  await expect(page).toHaveURL(/queue=outstanding/);
  await page.reload();
  await expect(status).toHaveText("Outstanding deliveries");
  await page.goBack();
  await expect(status).toHaveText("Awaiting inspection");
  await page.goto("/?list=1&queue=inspection");
  await page.getByRole("button", { name: "All purchase orders" }).click();
  await expect(status).toHaveText("All statuses");
});
test("workflow flyouts support keyboard navigation and mobile disclosure", async ({ page }) => {
  await page.goto("/?menu=1&role=reader");
  await page.getByRole("button", { name: "Purchases", exact: true }).click();
  const procurement = page.getByRole("menuitem", { name: "Procurement", exact: true });
  await procurement.focus();
  await page.keyboard.press("ArrowRight");
  const order = page.getByRole("menuitem", { name: "Purchase orders", exact: true });
  await expect(order).toHaveAttribute("aria-current", "page");
  await expect(order).toHaveAttribute("href", "/purchases/orders");
  await expect(page.getByRole("menuitem", { name: "Purchase requests" })).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  await expect(procurement).toBeFocused();
  await expect(page.getByRole("menuitem", { name: "Purchase settings" })).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 720 });
  await page.reload();
  await page.getByRole("button", { name: "Purchases", exact: true }).click();
  await procurement.click();
  await expect(order).toBeVisible();
  await page.getByRole("menuitem", { name: "Supplier management" }).click();
  await expect(order).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Suppliers", exact: true })).toBeVisible();
  await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
});
test("first reviewer cannot release or repeat a conditional approval", async ({ page }) => {
  await page.goto("/?state=pending&role=reviewer&dual=1");
  await expect(page.getByText(/Two independent approvals required/)).toBeVisible();
  await page.getByRole("button", { name: "Approve order", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Approve order", exact: true })
    .click();
  await expect(page.getByText(/1 of 2 approvals recorded/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve order", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark as sent", exact: true })).toHaveCount(0);
});
test("foreign payment rows and exported amounts keep their transaction currency", async ({
  page,
}) => {
  await page.goto("/?payments=1&role=reader&queue=unallocated");
  const row = page.getByRole("row").filter({ hasText: "Tokyo-01" });
  await expect(row).toContainText("JPY");
  await expect(row).toContainText("1,250");
  await expect(page.getByRole("link", { name: "New payment" })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const csv = await (
    await import("node:fs/promises")
  ).readFile(await (await download).path(), "utf8");
  expect(csv.replaceAll('"', "")).toContain("JPY,1250,100");
  await page.getByPlaceholder(/Search supplier/).fill("missing");
  await expect(page.getByText("No payments match these filters.")).toBeVisible();
});
