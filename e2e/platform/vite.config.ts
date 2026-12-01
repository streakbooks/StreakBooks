import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: path.resolve(import.meta.dirname, "../../node_modules/.vite-platform"),
  plugins: [react(), tailwind()],
  resolve: {
    alias: [
      {
        find: "@/lib/platform/automation.functions",
        replacement: path.resolve(import.meta.dirname, "automation-functions.ts"),
      },
      {
        find: "@/lib/platform/operations.functions",
        replacement: path.resolve(import.meta.dirname, "operations-functions.ts"),
      },
      {
        find: "@/lib/platform/access.functions",
        replacement: path.resolve(import.meta.dirname, "access-functions.ts"),
      },
      {
        find: "@/lib/platform/customers.functions",
        replacement: path.resolve(import.meta.dirname, "customers-functions.ts"),
      },
      {
        find: "@/lib/billing/commercial-offers.functions",
        replacement: path.resolve(import.meta.dirname, "offers-functions.ts"),
      },
      {
        find: "@/hooks/use-can",
        replacement: path.resolve(import.meta.dirname, "use-can.ts"),
      },
      {
        find: "@/lib/platform/promotions.functions",
        replacement: path.resolve(import.meta.dirname, "promotions-functions.ts"),
      },
      {
        find: "@/lib/billing/coupon-admin.functions",
        replacement: path.resolve(import.meta.dirname, "promotions-functions.ts"),
      },
      {
        find: "@/lib/platform/addons.functions",
        replacement: path.resolve(import.meta.dirname, "addons-functions.ts"),
      },
      {
        find: "@/lib/platform/plan-catalogue.functions",
        replacement: path.resolve(import.meta.dirname, "plans-functions.ts"),
      },
      {
        find: "@/lib/billing/country-pricing.functions",
        replacement: path.resolve(import.meta.dirname, "plans-functions.ts"),
      },
      {
        find: "@/lib/billing/platform-mutations.functions",
        replacement: path.resolve(import.meta.dirname, "plans-functions.ts"),
      },
      {
        find: "@/lib/platform/product-catalogue.functions",
        replacement: path.resolve(import.meta.dirname, "catalogue-functions.ts"),
      },
      {
        find: "@/lib/platform/feature-admin.functions",
        replacement: path.resolve(import.meta.dirname, "catalogue-functions.ts"),
      },
      {
        find: "@/lib/platform/subscriptions.functions",
        replacement: path.resolve(import.meta.dirname, "subscription-functions.ts"),
      },
      {
        find: "@/lib/billing/subscription-admin.functions",
        replacement: path.resolve(import.meta.dirname, "subscription-functions.ts"),
      },
      {
        find: "@/lib/billing/platform-commerce.functions",
        replacement: path.resolve(import.meta.dirname, "subscription-functions.ts"),
      },
      {
        find: "@/lib/billing/subscription-lifecycle.functions",
        replacement: path.resolve(import.meta.dirname, "subscription-functions.ts"),
      },
      {
        find: "@/lib/platform/platform.functions",
        replacement: path.resolve(import.meta.dirname, "functions.ts"),
      },
      { find: "@tanstack/react-start", replacement: path.resolve(import.meta.dirname, "start.ts") },
      { find: "@", replacement: path.resolve(import.meta.dirname, "../../src") },
    ],
  },
  server: { host: "127.0.0.1", port: 8097, strictPort: true },
});
