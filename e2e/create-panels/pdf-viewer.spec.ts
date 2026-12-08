import { expect, test } from "@playwright/test";

test("shared viewer reaches later pages and searches selectable PDF text without submitting the host form", async ({
  page,
}) => {
  await page.goto("/pdf-viewer.html");
  const viewer = page.getByRole("region", { name: "Five page fixture" });
  const input = viewer.getByRole("textbox", { name: "Page number" });
  await expect(input).toBeEnabled({ timeout: 20000 });
  await expect(viewer.getByText("/ 5", { exact: true })).toBeVisible();
  const viewport = viewer.getByLabel("PDF pages");
  await expect.poll(() => viewport.evaluate((element) => element.clientHeight)).toBeGreaterThan(0);
  await input.fill("5");
  await input.press("Enter");
  await expect(input).toHaveValue("5");
  await expect(viewer.locator('.page[data-page-number="5"] .textLayer')).toContainText(
    "UNIQUE FIFTH PAGE",
  );
  await viewer.getByRole("button", { name: "Pages", exact: true }).click();
  await expect(viewer.getByRole("button", { name: "Go to page 5" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await viewer.getByRole("button", { name: "Go to page 1" }).click();
  await expect(input).toHaveValue("1");
  const find = viewer.getByRole("textbox", { name: "Find text in PDF" });
  await find.fill("UNIQUE FIFTH PAGE");
  await expect(viewer.getByText("1 / 1", { exact: true })).toBeVisible();
  await expect(input).toHaveValue("5");
  await viewer.getByRole("button", { name: "Zoom in" }).click();
  await viewer.getByRole("button", { name: "Rotate clockwise" }).click();
  await viewer.getByRole("button", { name: "Download", exact: true }).click();
  await expect(page.getByText("Downloads: 1", { exact: true })).toBeVisible();
  await expect(page.getByText("Form submissions: 0", { exact: true })).toBeVisible();
});

test("print renders every page into an isolated print document", async ({ page }) => {
  await page.goto("/pdf-viewer.html");
  const viewer = page.getByRole("region", { name: "Five page fixture" });
  await expect(viewer.getByRole("button", { name: "Print", exact: true })).toBeEnabled({
    timeout: 20000,
  });
  await page.evaluate(() => {
    const nativeOpen = window.open.bind(window);
    window.open = (...args: Parameters<typeof window.open>) => {
      const target = nativeOpen(...args);
      if (target) {
        // Observe the browser print boundary without sending anything to a physical printer.
        target.print = () => {
          target.document.body.dataset.printed = "true";
        };
      }
      return target;
    };
  });
  const popupPromise = page.waitForEvent("popup");
  await viewer.getByRole("button", { name: "Print", exact: true }).click();
  const popup = await popupPromise;
  try {
    await expect(popup.locator("body")).toHaveAttribute("data-printed", "true", {
      timeout: 20000,
    });
    await expect(popup.locator(".printed-page canvas")).toHaveCount(5);
    expect(await popup.evaluate(() => window.opener === null)).toBe(true);
    await expect(page.getByText("Form submissions: 0", { exact: true })).toBeVisible();
  } finally {
    await popup.close();
  }
});

test("unsaved attachments preview locally and can reopen without submitting the host form", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) {
      writes.push(request.url());
    }
  });
  await page.goto("/pdf-viewer.html?draft");
  const viewer = page.getByRole("region", { name: "Unsaved invoice.pdf" });
  await expect(viewer.getByText("/ 5", { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(viewer.locator('.page[data-page-number="1"] .textLayer')).toContainText(
    "Invoice page 1",
  );
  await page.getByRole("button", { name: "Hide draft" }).click();
  await expect(viewer).toHaveCount(0);
  await page.getByRole("button", { name: "Show draft" }).click();
  await expect(viewer.getByText("/ 5", { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(page.getByText("Form submissions: 0", { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});

test("large PDF navigation and thumbnail rendering remain bounded", async ({ page }) => {
  await page.goto("/pdf-viewer.html?large");
  const viewer = page.getByRole("region", { name: "Five page fixture" });
  const input = viewer.getByRole("textbox", { name: "Page number" });
  await expect(viewer.getByText("/ 100", { exact: true })).toBeVisible({ timeout: 20000 });
  await input.fill("100");
  await input.press("Enter");
  await expect(input).toHaveValue("100");
  await expect(viewer.locator('.page[data-page-number="100"] .textLayer')).toContainText(
    "Invoice page 100",
    { timeout: 15000 },
  );
  await viewer.getByRole("button", { name: "Pages", exact: true }).click();
  const thumbnails = viewer.getByRole("complementary", { name: "Page thumbnails" });
  await expect(thumbnails.getByRole("button", { name: "Go to page 100" })).toBeVisible();
  expect(await thumbnails.locator("canvas").count()).toBeLessThanOrEqual(12);
  await viewer.getByRole("button", { name: "Print", exact: true }).click();
  await expect(viewer.getByText(/For documents over 50 pages/)).toBeVisible();
});
