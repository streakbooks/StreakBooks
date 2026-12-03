import { describe, expect, it } from "vitest";
import {
  GLOBAL_NAV_MENUS,
  LAUNCHER_NAV_ITEMS,
  navItems,
  visibleLauncherNavigation,
  visiblePrimaryNavigation,
} from "./nav";
import { activeNavItem, activeNavLabel } from "./nav-active";

/** These are all distinct, user-facing sidebar modules; aliases are not separate entries. */
const REQUIRED_MODULES = [
  ["Point of Sale", "/pos"],
  ["Dashboard", "/"],
  ["Banking", "/banking"],
  ["Sales", "/sales"],
  ["Purchases", "/purchases"],
  ["Expenses", "/expense-management"],
  ["Contacts", "/contacts"],
  ["CRM", "/crm"],
  ["Property Management", "/property-management"],
  ["Nonprofit", "/nonprofit"],
  ["Real Estate", "/real-estate"],
  ["Gym & Fitness", "/gym"],
  ["Education", "/education"],
  ["HR", "/hr"],
  ["Products & Services", "/products-services"],
  ["Files", "/files"],
  ["Accounting", "/accounting"],
  ["Action Center", "/notifications"],
  ["Messages", "/messages"],
  ["Budgets", "/budgets"],
  ["Fixed assets", "/fixed-assets"],
  ["Payroll", "/payroll"],
  ["Reports", "/reports"],
  ["Tax", "/tax"],
  ["Accountant", "/accountant"],
  ["Firm", "/firm"],
  ["Find an advisor", "/advisors"],
  ["Advisors admin", "/advisors-admin"],
  ["Advisor portal", "/advisors-portal"],
  ["App Store", "/app-store"],
  ["Developer", "/developer"],
  ["AI Assistant", "/ai-assistant"],
  ["Settings", "/settings"],
  ["Help", "/help"],
] as const;

describe("Full StreakBooks top-level navigation coverage", () => {
  it("uses the requested core module order and retains other workspaces in the launcher", () => {
    expect(GLOBAL_NAV_MENUS.map((menu) => menu.label)).toEqual([
      "Home",
      "Sales",
      "Purchases",
      "Banking",
      "Accounting",
      "Reporting",
      "Contacts",
      "Payroll",
      "Expenses",
      "Tax",
    ]);
    for (const menu of GLOBAL_NAV_MENUS) {
      expect(menu.entries.length).toBeGreaterThan(0);
      for (const entry of menu.entries) expect(entry.to.startsWith("/")).toBe(true);
    }
    const payrollMenu = GLOBAL_NAV_MENUS.find((menu) => menu.id === "payroll");
    const reportingMenu = GLOBAL_NAV_MENUS.find((menu) => menu.id === "reporting");
    expect(payrollMenu?.entries.map((entry) => entry.to)).toContain("/hr");
    expect(payrollMenu?.entries.map((entry) => entry.to)).toContain("/payroll/reports");
    expect(reportingMenu?.entries.some((entry) => entry.to.startsWith("/payroll/"))).toBe(false);
    const representedPaths = new Set([
      ...GLOBAL_NAV_MENUS.flatMap((menu) => menu.entries.map((entry) => entry.to)),
      ...LAUNCHER_NAV_ITEMS.map((item) => item.to),
    ]);
    for (const module of navItems) expect(representedPaths.has(module.to)).toBe(true);
    expect(GLOBAL_NAV_MENUS.some((menu) => menu.entries.some((entry) => entry.to === "/pos"))).toBe(
      true,
    );
    for (const path of ["/nonprofit", "/education", "/real-estate", "/firm", "/settings"]) {
      expect(LAUNCHER_NAV_ITEMS.some((item) => item.to === path)).toBe(true);
    }
  });

  it("registers every required navigation exactly once", () => {
    expect(navItems).toHaveLength(REQUIRED_MODULES.length);
    expect(new Set(navItems.map((item) => item.to)).size).toBe(navItems.length);
    expect(new Set(navItems.map((item) => item.label)).size).toBe(navItems.length);
    for (const [label, to] of REQUIRED_MODULES) {
      expect(navItems.filter((item) => item.label === label && item.to === to)).toHaveLength(1);
    }
  });

  it("retains a usable accessible label and real path for every module", () => {
    for (const item of navItems) {
      expect(item.label.trim()).not.toBe("");
      expect(item.description.trim()).not.toBe("");
      expect(item.to.startsWith("/")).toBe(true);
      expect(activeNavLabel(item.to)).toBe(item.label);
    }
  });

  it("keeps detail and submenu paths in their parent module", () => {
    for (const item of navItems.filter((entry) => entry.to !== "/")) {
      const nested = item.to + "/example-detail";
      expect(activeNavItem(nested)?.to).toBe(item.to);
      expect(activeNavLabel(nested + "?tab=history")).toBe(item.label);
    }
  });

  it("does not confuse route prefixes or unrelated workspaces", () => {
    expect(activeNavItem("/salesforce")).toBeNull();
    expect(activeNavItem("/app-storefront")).toBeNull();
    expect(activeNavItem("/developer-tools")).toBeNull();
    expect(activeNavLabel("/")).toBe("Dashboard");
  });

  it("filters primary menus and launcher modules from active-company permissions", () => {
    const granted = new Set(["sales.view", "products.manage", "company.view"]);
    const can = (permission: string) => granted.has(permission);
    const primary = visiblePrimaryNavigation(can);
    expect(primary.map((menu) => menu.id)).toContain("sales");
    expect(primary.map((menu) => menu.id)).not.toContain("banking");
    expect(primary.find((menu) => menu.id === "sales")?.entries.map((entry) => entry.to)).toContain(
      "/products-services",
    );
    expect(
      primary.find((menu) => menu.id === "sales")?.entries.map((entry) => entry.to),
    ).not.toContain("/pos");

    const launcher = visibleLauncherNavigation(can);
    expect(primary.map((menu) => menu.id)).toContain("contacts");
    expect(launcher.some((item) => item.to === "/education")).toBe(false);
    expect(launcher.some((item) => item.to === "/crm")).toBe(false);
  });

  it("keeps the home destination visible while the active company permissions are loading", () => {
    expect(visiblePrimaryNavigation(() => false).map((menu) => menu.id)).toEqual(["home"]);
    expect(visibleLauncherNavigation(() => false).filter((item) => item.permission)).toEqual([]);
  });
});
