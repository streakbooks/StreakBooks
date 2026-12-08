import { expect, test } from "@playwright/test";

test("shared viewer reaches later pages and searches selectable PDF text without submitting the host form", async ({ page }) => {
  await page.goto("/pdf-viewer.html");
  const viewer = page.getByRole("region", { name: "Five page fixture" });
  const input = viewer.getByRole("textbox", { name: "Page number" });
  await expect(input).toBeEnabled({ timeout: 20000 });
  await expect(viewer.getByText("/ 5", { exact: true })).toBeVisible();
  await input.fill("5");
  await input.press("Enter");
  await expect(input).toHaveValue("5");
  await expect(viewer.locator('.page[data-page-number="5"] .textLayer')).toContainText("UNIQUE FIFTH PAGE");
  await viewer.getByRole("button", { name: "Pages", exact: true }).click();
  await expect(viewer.getByRole("button", { name: "Go to page 5" })).toHaveAttribute("aria-current", "page");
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
