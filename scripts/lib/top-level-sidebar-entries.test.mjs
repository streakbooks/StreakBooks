import assert from "node:assert/strict";
import test from "node:test";
import { parseTopLevelSidebarEntries } from "./top-level-sidebar-entries.mjs";

test("reads only top-level sidebar entries and ignores repeated flyout destinations", () => {
  const source = `export const navItems: NavItem[] = [
  { label: "Point of Sale", to: "/pos", icon: Store },
  { label: "Sales", to: "/sales", icon: ReceiptText },
];

export const GLOBAL_NAV_MENUS = [{
  label: "Sales",
  to: "/sales",
  children: [{ label: "Point of Sale", to: "/pos" }],
}];`;

  assert.deepEqual(parseTopLevelSidebarEntries(source), [
    { label: "Point of Sale", href: "/pos" },
    { label: "Sales", href: "/sales" },
  ]);
});

test("fails clearly when the top-level navigation declaration is missing or incomplete", () => {
  assert.throws(() => parseTopLevelSidebarEntries("export const navItems = [];"), /navItems/);
  assert.throws(
    () => parseTopLevelSidebarEntries("export const navItems: NavItem[] = [\n{};"),
    /end of the top-level navItems/,
  );
});
