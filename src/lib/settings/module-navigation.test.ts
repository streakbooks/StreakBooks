import { describe, expect, it } from "vitest";
import { GLOBAL_NAV_MENUS } from "@/lib/nav";
import { WORKSPACE_SETTINGS, workspaceSettingsFor } from "./module-navigation";

describe("contextual workspace settings registry", () => {
  it("keeps destinations unique and rooted at implemented route paths", () => {
    expect(new Set(WORKSPACE_SETTINGS.map((item) => item.prefix)).size).toBe(
      WORKSPACE_SETTINGS.length,
    );
    for (const item of WORKSPACE_SETTINGS) {
      expect(item.prefix.startsWith("/")).toBe(true);
      expect(item.destination.to.startsWith("/")).toBe(true);
      expect(item.label.trim()).not.toBe("");
    }
  });

  it("provides the same settings destination lookup for each applicable primary workspace", () => {
    for (const menu of GLOBAL_NAV_MENUS) {
      if (menu.id === "home") continue; // Home uses personal dashboard preferences.
      expect(workspaceSettingsFor(menu.entries[0]?.to ?? ""), menu.id).toBeDefined();
    }
    expect(workspaceSettingsFor("/sales/invoices")?.destination.to).toBe("/sales/settings");
    expect(workspaceSettingsFor("/banking/reconcile")?.destination.section).toBe("banking");
  });

  it("does not let a settings prefix capture a similarly named workspace", () => {
    expect(workspaceSettingsFor("/salesforce")).toBeUndefined();
    expect(workspaceSettingsFor("/fileshare")).toBeUndefined();
  });
});
