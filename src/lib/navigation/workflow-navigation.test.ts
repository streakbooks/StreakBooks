import { describe, expect, it } from "vitest";
import { MODULE_REGISTRY } from "@/lib/modules/registry";
import {
  activeWorkflowEntry,
  GLOBAL_NAV_MENUS,
  groupWorkflowEntries,
  groupWorkspaceItems,
  navItems,
  visiblePrimaryNavigation,
  visibleLauncherNavigation,
} from "@/lib/nav";

describe("workflow navigation", () => {
  it("retains every existing primary destination exactly once", () => {
    for (const menu of GLOBAL_NAV_MENUS) {
      const grouped = groupWorkflowEntries(menu.id, menu.entries).flatMap((group) => group.entries);
      expect(grouped.map((entry) => entry.to).sort()).toEqual(
        menu.entries.map((entry) => entry.to).sort(),
      );
      expect(new Set(grouped.map((entry) => entry.to)).size).toBe(grouped.length);
    }
  });

  it("orders procurement before invoices and settlement", () => {
    const menu = GLOBAL_NAV_MENUS.find((menu) => menu.id === "purchases")!;
    const groups = groupWorkflowEntries(menu.id, menu.entries);
    expect(groups.map((group) => group.label)).toEqual([
      null,
      "Procurement",
      "Bills & accounts payable",
      "Payments & expenses",
      "Supplier management",
      "Configuration",
    ]);
    const paths = groups.flatMap((group) => group.entries.map((entry) => entry.to));
    expect(paths.indexOf("/purchases/orders")).toBeLessThan(paths.indexOf("/purchases/bills"));
  });

  it("never introduces an entry excluded by permission filtering", () => {
    for (const menu of visiblePrimaryNavigation(() => false)) {
      expect(groupWorkflowEntries(menu.id, menu.entries).flatMap((group) => group.entries)).toEqual(
        menu.entries,
      );
    }
    expect(groupWorkflowEntries("purchases", [])).toEqual([]);
  });

  it("shows requisitions only when company configuration and purchase permission allow them", () => {
    const paths = (canViewPurchases: boolean, requisitionsEnabled?: boolean) =>
      visiblePrimaryNavigation(
        (permission) => canViewPurchases && permission === "purchases.view",
        requisitionsEnabled === undefined ? {} : { requisitionsEnabled },
      ).flatMap((menu) => menu.entries.map((entry) => entry.to));

    expect(paths(true)).not.toContain("/purchases/requisitions");
    expect(paths(true, false)).not.toContain("/purchases/requisitions");
    expect(paths(true, true)).toContain("/purchases/requisitions");
    expect(paths(false, true)).not.toContain("/purchases/requisitions");
    expect(paths(true, false)).toContain("/purchases/orders");
  });

  it("selects the deepest active destination", () => {
    const entries = [
      { to: "/purchases", label: "Overview" },
      { to: "/purchases/bills", label: "Bills" },
    ];
    expect(activeWorkflowEntry("/purchases/bills/123", entries)).toBe("/purchases/bills");
    expect(activeWorkflowEntry("/purchases/orders", entries)).toBe("/purchases");
    expect(activeWorkflowEntry("/sales", entries)).toBeUndefined();
  });

  it("hides settings from users without the corresponding permission", () => {
    const menus = visiblePrimaryNavigation(
      (permission) => permission === "purchases.view" || permission === "payroll.view",
    );
    expect(menus.flatMap((menu) => menu.entries).map((entry) => entry.to)).not.toContain(
      "/purchases/settings",
    );
    expect(menus.flatMap((menu) => menu.entries).map((entry) => entry.to)).not.toContain(
      "/payroll/settings",
    );
  });

  it("preserves subnavigation metadata and permissions supplied by callers", () => {
    const entries = [
      { to: "/sales/invoices", label: "Invoices", exact: true, search: { tab: "draft" } },
      { to: "/sales/quotes", label: "Quotes", exact: false },
    ];
    const grouped = groupWorkflowEntries("sales", entries).flatMap((group) => group.entries);
    expect(grouped).toEqual([entries[1], entries[0]]);
    expect(grouped[1]).toBe(entries[0]);
  });

  it("keeps all registered subnavigation destinations without duplicates", () => {
    for (const module of MODULE_REGISTRY) {
      if (!module.subnav) continue;
      const key = module.id === "expense-management" ? "expenses" : module.id;
      const entries = groupWorkflowEntries(key, module.subnav).flatMap((group) => group.entries);
      expect(entries).toEqual(module.subnav);
      expect(new Set(entries.map((entry) => entry.to)).size).toBe(entries.length);
    }
  });

  it("preserves newly added routes without exposing empty groups", () => {
    const entry = { label: "Future route", to: "/future" };
    expect(groupWorkflowEntries("sales", [entry])).toEqual([{ label: null, entries: [entry] }]);
  });

  it("keeps permitted workspaces reachable when their parent menu is denied", () => {
    const crmOnly = visibleLauncherNavigation((permission) => permission === "crm.view");
    expect(crmOnly.map((item) => item.to)).toContain("/crm");
    const posOnly = visibleLauncherNavigation((permission) => permission === "pos.view");
    expect(posOnly.map((item) => item.to)).toContain("/pos");
    expect(posOnly.map((item) => item.to)).not.toContain("/sales");
  });

  it("does not duplicate launcher destinations already reachable through permitted menus", () => {
    const all = visibleLauncherNavigation(() => true);
    const primary = new Set(
      visiblePrimaryNavigation(() => true).flatMap((menu) => menu.entries.map((entry) => entry.to)),
    );
    expect(all.every((item) => !primary.has(item.to))).toBe(true);
  });

  it("groups all supplied workspace items without introducing new items", () => {
    const items = navItems.filter((item) => !item.permission);
    expect(
      groupWorkspaceItems(items)
        .flatMap((group) => group.entries)
        .map((item) => item.to)
        .sort(),
    ).toEqual(items.map((item) => item.to).sort());
  });
});
