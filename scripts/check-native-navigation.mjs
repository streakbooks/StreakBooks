#!/usr/bin/env node
import { readUiSource } from "./lib/ui-route-source.mjs";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
/**
 * Source audit for the actual StreakBooks app, complementary to Chromium fixture
 * tests and authenticated Playwright journeys. False successes are not allowed.
 * Only treat an element as navigational when it leads to a distinct URL.
 */

const read = (filename) => readUiSource(filename).source;
const failures = [];

// Full-page entry screens live inside AppShell. A fixed z-40 screen wrapper
// paints over the shared z-30 transaction navigation and recreates the bill bug.
const screenFiles = [];
const collectScreens = (directory) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) collectScreens(absolute);
    else if (/\.tsx?$/.test(entry.name)) screenFiles.push(absolute);
  }
};
collectScreens(path.resolve("src/screens"));
for (const file of screenFiles) {
  const source = readFileSync(file, "utf8");
  const classNames = [...source.matchAll(/\bclassName\s*=\s*(?:cn\()?["'`]([^"'`]+)["'`]/g)].map(
    (match) => match[1] ?? "",
  );
  if (
    classNames.some(
      (value) =>
        /\bfixed\b/.test(value) &&
        /\binset-0\b/.test(value) &&
        /\bz-40\b/.test(value) &&
        /\bmin-h-screen\b/.test(value),
    )
  ) {
    failures.push(
      `${path.relative(process.cwd(), file)} uses a screen-level fixed overlay that can cover AppShell transaction navigation.`,
    );
  }
}
const required = [
  ["src/components/layout/AppShell.tsx", ["<Link", "<NavLink", 'aria-label="Main"']],
  [
    "src/components/common/ModuleSubnav.tsx",
    ["<Link", "SettingsDestinationLink", "aria-current", "search={item.search"],
  ],
  [
    "src/components/banking/BankingSubnav.tsx",
    ["<ModuleSubnav", 'label="Banking"', 'to: "/banking/transactions"', 'to: "/banking/reconcile"'],
  ],
  ["src/components/settings/SettingsNav.tsx", ["<Link"]],
  ["src/components/settings/SettingsOverviewPanel.tsx", ["<Link", 'to="/settings"']],
  ["src/components/settings/SettingsCommandPalette.tsx", ["<Link", "onLinkClick"]],
  ["src/components/layout/GlobalSearch.tsx", ["<Link", "handleNativeLinkClick"]],
  [
    "src/routes/_authenticated/purchases/bills.index.tsx",
    ['to="/purchases/bills"', 'to="/purchases/bills/$billId"'],
  ],
  [
    "src/routes/_authenticated/purchases/recurring.index.tsx",
    ['to="/purchases/recurring"', 'role="tab"'],
  ],
  ["src/routes/_authenticated/accounting.tsx", ['to="/accounting"', 'role="tab"']],
  ["src/routes/_authenticated/tax.tsx", ['to="/tax"', 'role="tab"']],
  ["src/routes/_authenticated/contacts/index.tsx", ['to="/contacts"', 'role="tab"']],
  [
    "src/routes/_authenticated/contacts/$contactId.tsx",
    ['to="/contacts/$contactId"', 'role="tab"'],
  ],
  ["src/routes/_authenticated/fixed-assets.index.tsx", ['to="/fixed-assets"', 'role="tab"']],
  [
    "src/routes/_authenticated/reports/index.tsx",
    ['to="/reports"', 'role="tab"', 'aria-label="Reporting modules"'],
  ],
  ["src/components/reports/ReportingHome.tsx", ['to="/reports"', "Open custom library"]],
  ["src/components/reports/ReportPacksWorkspace.tsx", ['to="/reports"', "pack: p.id"]],
  ["src/components/reports/SavedViews.tsx", ['to="/reports/$reportId"']],
  ["src/routes/_authenticated/files.tsx", ['to="/files"', "folder: folder.id", "file: f.id"]],
  ["src/routes/_authenticated/notifications.tsx", ['to="/notifications"', "href={path}"]],
  ["src/components/platform/PlatformOverview.tsx", ['to="/platform"']],
  ["src/routes/_authenticated/platform.tsx", ["<PlatformSidebarNav", "<PlatformAreaHeader"]],
  [
    "src/components/platform/PlatformAreaNav.tsx",
    [
      'to="/platform"',
      'to="/platform/billing"',
      'to="/platform/operations"',
      'to="/platform/automation"',
      "aria-current",
    ],
  ],
  ["src/lib/navigation/native-tab.ts", ["handleNativeTabKeyDown", "nativeTabLinkClass"]],
];
for (const [file, markers] of required) {
  try {
    const source = read(file);
    for (const marker of markers)
      if (!source.includes(marker))
        failures.push(`${file} lacks expected native navigation: ${marker}`);
  } catch (error) {
    failures.push(
      `${file} could not be audited: ${error instanceof Error ? error.message : error}`,
    );
  }
}

const oldRedirect = read("src/routes/_authenticated/purchases/bills.index.tsx");
if (oldRedirect.includes("window.location.href"))
  failures.push("Bills workspace must not use window.location.href for in-app record navigation.");

for (const file of [
  "src/routes/_authenticated/accounting.tsx",
  "src/routes/_authenticated/reports/index.tsx",
  "src/routes/_authenticated/contacts/index.tsx",
  "src/routes/_authenticated/contacts/$contactId.tsx",
  "src/routes/_authenticated/tax.tsx",
  "src/routes/_authenticated/fixed-assets.index.tsx",
  "src/routes/_authenticated/purchases/recurring.index.tsx",
  "src/routes/_authenticated/settings.tsx",
]) {
  const source = read(file);
  if (!source.includes("onKeyDown={handleNativeTabKeyDown}"))
    failures.push(`${file}: hyperlink tablist keyboard navigation missing`);
}

const reports = read("src/routes/_authenticated/reports/index.tsx");
const tabs =
  read("src/lib/reports/centre-search.ts")
    .match(/export const REPORTING_TABS = \[([\s\S]*?)\] as const;/)?.[1]
    ?.match(/"[^"]+"/g)
    ?.map((value) => JSON.parse(value)) ?? [];
if (tabs.length !== 11) failures.push(`Expected 11 supported reporting tabs; found ${tabs.length}`);
for (const tab of tabs)
  if (!reports.includes(`["${tab}",`) && !reports.includes(`["${tab}"`))
    failures.push(`Reports Centre is missing the ${tab} native section link.`);

// Comprehensive top-level source/route coverage; not a claim of live functionality.
const EXPECTED_TOP_LEVEL = new Map([
  ["Point of Sale", "/pos"],
  ["Dashboard", "/"],
  ["Banking", "/banking"],
  ["Sales", "/sales"],
  ["Purchases", "/purchases"],
  ["Expenses", "/expense-management"],
  ["CRM", "/crm"],
  ["Property Management", "/property-management"],
  ["Nonprofit", "/nonprofit"],
  ["Real Estate", "/real-estate"],
  ["Gym & Fitness", "/gym"],
  ["HR", "/hr"],
  ["Education", "/education"],
  ["Contacts", "/contacts"],
  ["Products & Services", "/products-services"],
  ["Files", "/files"],
  ["Accounting", "/accounting"],
  ["Messages", "/messages"],
  ["Action Center", "/notifications"],
  ["Budgets", "/budgets"],
  ["Fixed assets", "/fixed-assets"],
  ["Payroll", "/payroll"],
  ["Reports", "/reports"],
  ["Tax", "/tax"],
  ["Find an advisor", "/advisors"],
  ["Accountant", "/accountant"],
  ["Firm", "/firm"],
  ["Advisors admin", "/advisors-admin"],
  ["Advisor portal", "/advisors-portal"],
  ["App Store", "/app-store"],
  ["Developer", "/developer"],
  ["AI Assistant", "/ai-assistant"],
  ["Settings", "/settings"],
  ["Help", "/help"],
]);
const registeredRoutePaths = new Set(
  [...read("src/routeTree.gen.ts").matchAll(/(?:\bpath:|\bfullPath:|\|)\s*'([^']+)'/g)].map(
    (match) => match[1].replace(/\/+$/, "") || "/",
  ),
);
const registeredRouteTemplates = [...registeredRoutePaths].map(
  (path) =>
    new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\$[^/]+/g, "[^/]+")}$`),
);
const hasRegisteredRoute = (path) =>
  registeredRoutePaths.has(path) ||
  registeredRouteTemplates.some((template) => template.test(path));
const navSource = read("src/lib/nav.ts");
const sidebarCatalogue = navSource.match(/export const navItems:[\s\S]*?\n\];/)?.[0] ?? "";
const globalMenuSource = navSource.match(/export const GLOBAL_NAV_MENUS:[\s\S]*?\n\];/)?.[0] ?? "";
const navigationEntries = [
  ...sidebarCatalogue.matchAll(/\blabel:\s*"([^"]+)"\s*,\s*to:\s*"([^"]+)"/g),
].map((match) => ({ label: match[1], to: match[2] }));
const seenLabels = new Set();
const seenPaths = new Set();
for (const item of navigationEntries) {
  if (seenLabels.has(item.label)) failures.push(`Duplicate sidebar label: ${item.label}`);
  if (seenPaths.has(item.to)) failures.push(`Duplicate sidebar destination: ${item.to}`);
  seenLabels.add(item.label);
  seenPaths.add(item.to);
  if (!hasRegisteredRoute(item.to))
    failures.push(`Sidebar destination missing in generated router: ${item.label} (${item.to})`);
}
for (const [label, destination] of EXPECTED_TOP_LEVEL) {
  if (!navigationEntries.some((item) => item.label === label && item.to === destination))
    failures.push(`Missing/moved required module: ${label} -> ${destination}`);
}
if (navigationEntries.length !== EXPECTED_TOP_LEVEL.size)
  failures.push(
    `Expected ${EXPECTED_TOP_LEVEL.size} unique top-level modules; found ${navigationEntries.length}`,
  );

const expectedPrimaryOrder = [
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
];
const primaryLabels = [...globalMenuSource.matchAll(/\blabel:\s*"([^"]+)"\s*,\s*icon:/g)].map(
  (match) => match[1],
);
if (JSON.stringify(primaryLabels) !== JSON.stringify(expectedPrimaryOrder))
  failures.push(`Primary module order mismatch: ${primaryLabels.join(", ")}`);
for (const [, label, destination] of globalMenuSource.matchAll(
  /\blabel:\s*"([^"]+)"\s*,\s*to:\s*"([^"]+)"/g,
)) {
  if (!hasRegisteredRoute(destination))
    failures.push(`Global menu destination missing in generated router: ${label} (${destination})`);
}

const known = (navSource.match(/\blabel:\s*"/g) ?? []).length;
if (known < 18)
  failures.push(`Navigation catalogue unexpectedly shrank: ${known} labelled entries`);

if (failures.length) {
  for (const reason of failures) process.stderr.write(`FAIL ${reason}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Native navigation source audit passed: ${required.length} files and ${tabs.length} reporting tabs.\n`,
  );
}
