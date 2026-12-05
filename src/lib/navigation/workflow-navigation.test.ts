import { describe, expect, it } from "vitest";
import { GLOBAL_NAV_MENUS, groupWorkflowEntries, groupWorkspaceItems, navItems, visiblePrimaryNavigation } from "@/lib/nav";

describe("workflow navigation", () => {
  it("retains every existing primary destination exactly once", () => {
    for (const menu of GLOBAL_NAV_MENUS) {
      const grouped = groupWorkflowEntries(menu.id, menu.entries).flatMap(group => group.entries);
      expect(grouped.map(entry => entry.to).sort()).toEqual(menu.entries.map(entry => entry.to).sort());
      expect(new Set(grouped.map(entry => entry.to)).size).toBe(grouped.length);
    }
  });

  it("orders procurement before invoices and settlement", () => {
    const menu = GLOBAL_NAV_MENUS.find(menu => menu.id === "purchases")!;
    const groups = groupWorkflowEntries(menu.id, menu.entries);
    expect(groups.map(group => group.label)).toEqual([null, "Procurement", "Bills & accounts payable", "Payments & expenses", "Supplier management", "Configuration"]);
    const paths = groups.flatMap(group => group.entries.map(entry => entry.to));
    expect(paths.indexOf("/purchases/orders")).toBeLessThan(paths.indexOf("/purchases/bills"));
  });

  it("never introduces an entry excluded by permission filtering", () => {
    for (const menu of visiblePrimaryNavigation(() => false)) {
      expect(groupWorkflowEntries(menu.id, menu.entries).flatMap(group => group.entries)).toEqual(menu.entries);
    }
    expect(groupWorkflowEntries("purchases", [])).toEqual([]);
  });

  it("preserves newly added routes without exposing empty groups", () => {
    const entry = { label: "Future route", to: "/future" };
    expect(groupWorkflowEntries("sales", [entry])).toEqual([{ label: null, entries: [entry] }]);
  });

  it("groups all supplied workspace items without introducing new items", () => {
    const items = navItems.filter(item => !item.permission);
    expect(groupWorkspaceItems(items).flatMap(group => group.entries).map(item => item.to).sort()).toEqual(items.map(item => item.to).sort());
  });
});
