import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
const port = Number(process.env.PURCHASE_E2E_PORT || "8097");
export default defineConfig({
  testDir: "./e2e/purchase-orders",
  timeout: 30000,
  retries: 0,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://127.0.0.1:${port}`,
    launchOptions: { ...(executablePath ? { executablePath } : {}), args: ["--no-sandbox"] },
  },
  webServer: {
    command: "npx vite --config e2e/purchase-orders/vite.config.ts",
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
