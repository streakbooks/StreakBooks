import { describe, expect, it } from "vitest";
import { effectiveBindings, normalizeBinding, validatePreferences, exportShortcuts, importShortcuts, resetCategory } from "./keybindings";

describe("keyboard shortcut preferences", () => {
  it("preserves existing default search shortcuts", () => {
    expect(effectiveBindings({}, "global.search")).toEqual(["Ctrl+K", "Meta+K"]);
    expect(effectiveBindings({}, "settings.search")).toEqual(["Ctrl+Shift+K", "Meta+Shift+K"]);
  });
  it("normalizes modifier order and letter case", () => {
    expect(normalizeBinding("Shift+Alt+b")).toBe("Alt+Shift+B");
  });
  it.each(["K", "Ctrl+C", "Meta+W", "Ctrl+Alt+K", "Alt+K", "Ctrl+Ctrl+K", "F5", "Ctrl+1"])("rejects unsafe combination %s", (binding) => {
    expect(normalizeBinding(binding)).toBeNull();
  });
  it("supports disabled actions and multiple bindings", () => {
    const prefs = validatePreferences({ "global.search": [], "settings.search": ["Alt+Shift+B", "Alt+Shift+I"] });
    expect(effectiveBindings(prefs, "global.search")).toEqual([]);
    expect(effectiveBindings(prefs, "settings.search")).toHaveLength(2);
  });
  it("rejects conflicts against unchanged defaults", () => {
    expect(() => validatePreferences({ "settings.search": ["Ctrl+K"] })).toThrow(/assigned/);
  });
  it("rejects unknown actions and duplicate bindings", () => {
    expect(() => validatePreferences({ "post-payment": ["Alt+Shift+P"] })).toThrow();
    expect(() => validatePreferences({ "global.search": ["Alt+Shift+B", "Shift+Alt+b"] })).toThrow();
  });
});

describe("portable keyboard preferences", () => {
  it("round trips an explicitly unassigned shortcut", () => {
    expect(importShortcuts(exportShortcuts({ "global.search": [] }))).toEqual({ "global.search": [] });
  });
  it("rejects unknown versions, oversized data and injected action ids", () => {
    expect(() => importShortcuts('{"version":2,"bindings":{}}')).toThrow();
    expect(() => importShortcuts(" ".repeat(65537))).toThrow();
    expect(() => importShortcuts('{"version":1,"bindings":{"delete-record":["Alt+Shift+D"]}}')).toThrow();
  });
  it("resets only the selected category", () => {
    expect(resetCategory({ "global.search": [], "settings.search": [] }, "Global")).toEqual({ "settings.search": [] });
  });
});
