import { describe, expect, it } from "vitest";
import { validateShortcutProfiles } from "./profiles";

describe("shortcut profiles", () => {
  it("trims names and validates a saved disabled binding", () => {
    expect(
      validateShortcutProfiles([{ name: " Bookkeeper ", bindings: { "global.search": [] } }]),
    ).toEqual([{ name: "Bookkeeper", bindings: { "global.search": [] } }]);
  });
  it("rejects duplicate names case-insensitively", () => {
    expect(() =>
      validateShortcutProfiles([
        { name: "Accounting", bindings: {} },
        { name: "accounting", bindings: {} },
      ]),
    ).toThrow(/unique/);
  });
  it("rejects more than twelve profiles", () => {
    expect(() =>
      validateShortcutProfiles(
        Array.from({ length: 13 }, (_, i) => ({ name: String(i), bindings: {} })),
      ),
    ).toThrow();
  });
  it("rejects unknown actions, reserved shortcuts and malformed names", () => {
    expect(() =>
      validateShortcutProfiles([{ name: "A", bindings: { unknown: ["Alt+Shift+B"] } }]),
    ).toThrow();
    expect(() =>
      validateShortcutProfiles([{ name: "A", bindings: { "global.search": ["Ctrl+C"] } }]),
    ).toThrow();
    expect(() => validateShortcutProfiles([{ name: " ", bindings: {} }])).toThrow();
    expect(() => validateShortcutProfiles([{ name: "Book\nkeeper", bindings: {} }])).toThrow();
  });
});
