import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
const phase = process.argv[2],
  dir = "docs/ux/evidence/create-workspace/" + phase;
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const rows = [];
try {
  for (const width of [1920, 768, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    for (const path of [
      "/sales/invoices/new",
      "/sales/quotes/new",
      "/sales/credit-notes/new",
      "/purchases/bills/new",
    ]) {
      await page.goto("http://127.0.0.1:8081" + path);
      const editor = page
        .locator('[data-slot="transaction-workspace"],[data-slot="bill-workspace-layout"]')
        .first();
      await editor.waitFor();
      await page.evaluate(() => document.fonts.ready);
      const metrics = await editor.evaluate((el) => {
        const box = (x) => {
          if (!x) return null;
          const { top, height, width } = x.getBoundingClientRect();
          return { top, height, width };
        };
        return {
          editor: box(el),
          heading: box(el.querySelector("h1")),
          firstField: box(el.querySelector("input:not([type=hidden])")),
          grid: box(el.querySelector("table,[role=grid]")),
          documentWidth: document.documentElement.scrollWidth,
        };
      });
      rows.push({ path, width, ...metrics });
      await page.screenshot({ path: dir + "/" + path.split("/")[2] + "-" + width + ".png" });
    }
    await page.close();
  }
  writeFileSync(dir + "/measurements.json", JSON.stringify(rows, null, 2) + "\n");
} finally {
  await browser.close();
}
