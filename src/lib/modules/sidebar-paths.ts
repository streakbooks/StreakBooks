/**
 * Paths of the modules shown in the sidebar (MODULE_REGISTRY entries with `inSidebar: true`).
 * A dependency-free copy so router-level validators (settings return links) do not load the
 * full module registry into the client bootstrap. `sidebar-paths.test.ts` fails if this list
 * and MODULE_REGISTRY ever differ.
 */
export const SIDEBAR_MODULE_PATHS = [
  "/",
  "/banking",
  "/pos",
  "/sales",
  "/purchases",
  "/expense-management",
  "/crm",
  "/property-management",
  "/nonprofit",
  "/education",
  "/real-estate",
  "/gym",
  "/hr",
  "/contacts",
  "/products-services",
  "/files",
  "/accounting",
  "/budgets",
  "/fixed-assets",
  "/payroll",
  "/reports",
  "/tax",
  "/advisors",
  "/accountant",
  "/firm",
  "/advisors-admin",
  "/advisors-portal",
  "/notifications",
  "/app-store",
  "/developer",
  "/messages",
  "/ai-assistant",
  "/settings",
  "/help",
] as const;

