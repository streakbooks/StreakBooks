import { describe, expect, it } from "vitest";
import { buildNavigationShortcuts, canUseNavigationShortcut } from "./navigation-catalog";
import { NAVIGATION_SHORTCUTS } from "./navigation-actions";
import { effectiveBindings, validatePreferences } from "./keybindings";

describe("navigation shortcut catalog", () => {
  it("deduplicates paths and preserves root and parent permissions", () => {
    const actions = buildNavigationShortcuts(
      [{ label: "Products", to: "/products", permission: "products.manage" }],
      [
        {
          label: "Sales",
          permission: "sales.view",
          entries: [{ label: "Products", to: "/products" }],
        },
        {
          label: "Contacts",
          permission: "company.view",
          entries: [{ label: "Products", to: "/products" }],
        },
      ],
    );
    expect(actions).toHaveLength(1);
    const action = actions[0]!;
    expect(canUseNavigationShortcut(action, (permission) => permission === "sales.view")).toBe(
      false,
    );
    expect(
      canUseNavigationShortcut(action, (permission) =>
        ["sales.view", "products.manage"].includes(permission),
      ),
    ).toBe(true);
    expect(
      canUseNavigationShortcut(action, (permission) =>
        ["company.view", "products.manage"].includes(permission),
      ),
    ).toBe(true);
  });
  it("excludes unrestricted administrative and external destinations", () => {
    expect(
      buildNavigationShortcuts(
        [
          { label: "Dashboard", to: "/" },
          { label: "Admin", to: "/advisors-admin" },
          { label: "External", to: "//example.org", permission: "sales.view" },
        ],
        [],
      ).map((action) => action.path),
    ).toEqual(["/"]);
  });
  it("exposes core and industry navigation without default key collisions", () => {
    for (const path of [
      "/sales/invoices",
      "/purchases/bills",
      "/banking/reconcile",
      "/reports",
      "/education",
      "/nonprofit",
      "/gym",
      "/real-estate",
    ]) {
      const action = NAVIGATION_SHORTCUTS.find((item) => item.path === path);
      expect(action, path).toBeDefined();
      expect(effectiveBindings({}, action!.id)).toEqual([]);
    }
    expect(new Set(NAVIGATION_SHORTCUTS.map((action) => action.id)).size).toBe(
      NAVIGATION_SHORTCUTS.length,
    );
    expect(validatePreferences({ "navigation.route:/purchases/bills": ["Alt+Shift+B"] })).toEqual({
      "navigation.route:/purchases/bills": ["Alt+Shift+B"],
    });
    expect(() =>
      validatePreferences({ "navigation.route:/advisors-admin": ["Alt+Shift+B"] }),
    ).toThrow();
  });
});

it("requires both procurement configuration and purchase access for requisitions", () => {
  const action = NAVIGATION_SHORTCUTS.find((item) => item.path === "/purchases/requisitions")!;
  expect(canUseNavigationShortcut(action, () => true)).toBe(false);
  expect(canUseNavigationShortcut(action, () => true, false)).toBe(false);
  expect(canUseNavigationShortcut(action, (p) => p !== "purchases.view", true)).toBe(false);
  expect(canUseNavigationShortcut(action, () => true, true)).toBe(true);
});
