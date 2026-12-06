import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createHash } from "node:crypto";

test("official wordmark preserves approved pixels and proportions at every breakpoint", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/auth", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Welcome back", exact: true })).toBeVisible({
    timeout: 60_000,
  });
  const logo = page.locator('img[alt="StreakBooks"]:visible').first();
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("src", "/brand/streakbooks-logo.png");
  const servedLogo = await page.request.get("/brand/streakbooks-logo.png");
  expect(servedLogo.ok()).toBe(true);
  expect(
    createHash("sha256")
      .update(await servedLogo.body())
      .digest("hex"),
  ).toBe("40ed9a7a43e9ca88453671a49061909a818421823c064bef9f617ff3d930d04c");
  await expect
    .poll(() => logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth))
    .toBe(1100);
  expect(
    await logo.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]),
  ).toEqual([1100, 230]);

  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const visibleLogo = page.locator('img[alt="StreakBooks"]:visible').first();
    await expect(visibleLogo).toBeVisible();
    const dimensions = await visibleLogo.evaluate((image: HTMLImageElement) => {
      const box = image.getBoundingClientRect();
      return {
        width: box.width,
        height: box.height,
        ratio: box.width / box.height,
        objectFit: getComputedStyle(image).objectFit,
      };
    });
    expect(dimensions.width).toBeGreaterThan(0);
    expect(dimensions.height).toBeGreaterThan(0);
    expect(dimensions.ratio).toBeCloseTo(1100 / 230, 1);
    expect(dimensions.objectFit).toBe("contain");
  }
});

// Real app/router/components, anonymous contexts, no authentication or financial mutations.
for (const mode of ["light", "dark"]) {
  for (const [route, heading] of [
    ["/auth", "Welcome back"],
    ["/forgot-password", "Reset your password"],
    ["/reset-password", "Choose a new password"],
    ["/portal/login", "Customer and supplier portal"],
    ["/advisors", "Your business deserves better financial clarity."],
  ]) {
    test(`${route} renders accessibly in ${mode} without external requests`, async ({ page }) => {
      const errors: string[] = [];
      const external: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", (request) => {
        const url = new URL(request.request().url());
        if (["http:", "https:"].includes(url.protocol) && url.hostname !== "127.0.0.1") {
          external.push(url.hostname);
          return request.abort();
        }
        return request.continue();
      });
      await page.addInitScript((theme) => localStorage.setItem("streakbooks-theme", theme), mode);
      const response = await page.goto(route!, { waitUntil: "domcontentloaded", timeout: 90_000 });
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: heading!, exact: true })).toBeVisible({
        timeout: 60_000,
      });
      await page.evaluate(() => document.fonts.ready);
      for (const width of [1440, 768, 375]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
      }
      const audit = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(audit.violations).toEqual([]);
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
    });
  }
}
