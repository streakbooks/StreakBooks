import { z } from "zod";
import type { Section } from "./catalog";
import type { OpsModule } from "./operations";
import type { AutomationModule } from "./automation";

/**
 * Platform Admin information architecture.
 *
 * Every administrative screen belongs to exactly one area. The sidebar lists
 * areas; each area shows its pages as tabs. Visibility mirrors the permission
 * each page's server functions require, so the navigation never offers a page
 * the database would refuse. Hiding a link is a convenience only: the
 * server and RLS remain the authority.
 */

export const billingViews = [
  "pricing",
  "promotions",
  "partners",
  "legal",
  "trials",
  "customer-access",
  "payments",
  "finance",
  "api-keys",
  "analytics",
] as const;
export type BillingView = (typeof billingViews)[number];
export const billingViewSchema = z.enum(billingViews);

/**
 * `view` stays optional so existing `/platform/billing` links keep working and
 * open Country pricing. Rejected values are cleared explicitly because
 * TanStack merges validated search with the raw URL.
 */
export function parseBillingSearch(raw: Record<string, unknown>): {
  view?: BillingView | undefined;
} {
  const parsed = billingViewSchema.safeParse(raw["view"]);
  return { view: parsed.success ? parsed.data : undefined };
}

export type AdminTarget =
  | { kind: "section"; section: Section }
  | { kind: "billing"; view: BillingView }
  | { kind: "ops"; module: OpsModule }
  | { kind: "automation"; module: AutomationModule }
  | { kind: "path"; path: AdminPath };

/** Dedicated Platform Admin pages; each owns its URL and any record pages below it. */
export const adminPaths = [
  "/platform/subscriptions",
  "/platform/industries",
  "/platform/features",
  "/platform/plans",
  "/platform/addons",
  "/platform/promotions",
  "/platform/customers",
  "/platform/access",
  "/platform/audit",
] as const;
export type AdminPath = (typeof adminPaths)[number];

export type AdminPage = {
  id: string;
  label: string;
  /** Any one of these platform permissions shows the page. */
  anyOf: readonly string[];
  target: AdminTarget;
};

export type AdminArea = {
  id: string;
  label: string;
  description: string;
  pages: readonly AdminPage[];
};

const BILLING = ["billing.view"] as const;

export const adminAreas: readonly AdminArea[] = [
  {
    id: "overview",
    label: "Overview",
    description: "Organisations, subscriptions, revenue and registrations at a glance.",
    pages: [
      {
        id: "dashboard",
        label: "Dashboard",
        anyOf: ["overview.view"],
        target: { kind: "section", section: "overview" },
      },
    ],
  },
  {
    id: "product",
    label: "Product configuration",
    description:
      "Feature catalogue, industries, plan features, rollouts, integrations and country defaults.",
    pages: [
      {
        id: "feature-catalogue",
        label: "Feature catalogue",
        anyOf: ["features.view"],
        target: { kind: "path", path: "/platform/features" },
      },
      {
        id: "industries",
        label: "Industries",
        anyOf: ["features.view"],
        target: { kind: "path", path: "/platform/industries" },
      },
      {
        id: "features",
        label: "Plan features and rollouts",
        anyOf: ["features.view"],
        target: { kind: "section", section: "features" },
      },
      {
        id: "integrations",
        label: "Integrations",
        anyOf: ["integrations.view"],
        target: { kind: "section", section: "integrations" },
      },
      {
        id: "api",
        label: "API policies",
        anyOf: ["api.view"],
        target: { kind: "section", section: "api" },
      },
      {
        id: "accounting",
        label: "Country accounting defaults",
        anyOf: ["accounting.view"],
        target: { kind: "section", section: "accounting" },
      },
    ],
  },
  {
    id: "commercial",
    label: "Plans and pricing",
    description:
      "Plans, add-ons, country prices, promotions, partner programmes and customer terms.",
    pages: [
      {
        id: "plans",
        label: "Plans",
        anyOf: BILLING,
        target: { kind: "path", path: "/platform/plans" },
      },
      {
        id: "addons",
        label: "Add-ons",
        anyOf: BILLING,
        target: { kind: "path", path: "/platform/addons" },
      },
      {
        id: "pricing",
        label: "Country pricing",
        anyOf: BILLING,
        target: { kind: "billing", view: "pricing" },
      },
      {
        id: "promotions",
        label: "Promotions",
        anyOf: BILLING,
        target: { kind: "path", path: "/platform/promotions" },
      },
      {
        id: "partners",
        label: "Partner programmes",
        anyOf: BILLING,
        target: { kind: "billing", view: "partners" },
      },
      {
        id: "legal",
        label: "Terms and legal documents",
        anyOf: BILLING,
        target: { kind: "billing", view: "legal" },
      },
    ],
  },
  {
    id: "subscriptions",
    label: "Subscriptions",
    description: "Customer subscriptions, renewals, cancellations and trials.",
    pages: [
      {
        id: "subscriptions",
        label: "All subscriptions",
        anyOf: ["subscriptions.view"],
        target: { kind: "path", path: "/platform/subscriptions" },
      },
      {
        id: "trials",
        label: "Trials",
        anyOf: BILLING,
        target: { kind: "billing", view: "trials" },
      },
    ],
  },
  {
    id: "customers",
    label: "Customers",
    description: "Businesses, accounting firms, users, segments and support.",
    pages: [
      {
        id: "organisations",
        label: "Organisations",
        anyOf: ["businesses.view"],
        target: { kind: "path", path: "/platform/customers" },
      },
      {
        id: "businesses",
        label: "Business records and bulk actions",
        anyOf: ["businesses.view"],
        target: { kind: "section", section: "businesses" },
      },
      {
        id: "firms",
        label: "Accounting firms",
        anyOf: ["firms.view"],
        target: { kind: "section", section: "firms" },
      },
      {
        id: "users",
        label: "Users",
        anyOf: ["users.view"],
        target: { kind: "section", section: "users" },
      },
      {
        id: "segments",
        label: "Segments",
        anyOf: ["businesses.view"],
        target: { kind: "ops", module: "segments" },
      },
      {
        id: "cases",
        label: "Service cases",
        anyOf: ["support.view"],
        target: { kind: "ops", module: "cases" },
      },
      {
        id: "support",
        label: "Support access",
        anyOf: ["support.view"],
        target: { kind: "section", section: "support" },
      },
    ],
  },
  {
    id: "entitlements",
    label: "Entitlements and access",
    description: "Complimentary access, temporary grants, feature overrides and usage limits.",
    pages: [
      {
        id: "customer-access",
        label: "Customer grants and overrides",
        anyOf: BILLING,
        target: { kind: "billing", view: "customer-access" },
      },
    ],
  },
  {
    id: "billing",
    label: "Billing and payments",
    description: "Razorpay and Stripe routing, invoices, tax, refunds and provider events.",
    pages: [
      {
        id: "payments",
        label: "Payment providers",
        anyOf: BILLING,
        target: { kind: "billing", view: "payments" },
      },
      {
        id: "finance",
        label: "Invoicing, tax and refunds",
        anyOf: BILLING,
        target: { kind: "billing", view: "finance" },
      },
      {
        id: "events",
        label: "Provider event log",
        anyOf: ["billing.view"],
        target: { kind: "section", section: "billing" },
      },
      {
        id: "api-keys",
        label: "Billing API keys",
        anyOf: BILLING,
        target: { kind: "billing", view: "api-keys" },
      },
    ],
  },
  {
    id: "analytics",
    label: "Analytics",
    description: "MRR, ARR, churn, conversion, promotions and partner performance.",
    pages: [
      {
        id: "revenue",
        label: "Revenue and subscriptions",
        anyOf: BILLING,
        target: { kind: "billing", view: "analytics" },
      },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    description: "System health, incidents, releases, background jobs and alerts.",
    pages: [
      {
        id: "monitoring",
        label: "System health",
        anyOf: ["monitoring.view"],
        target: { kind: "section", section: "monitoring" },
      },
      {
        id: "incidents",
        label: "Incidents",
        anyOf: ["support.view"],
        target: { kind: "ops", module: "incidents" },
      },
      {
        id: "releases",
        label: "Releases",
        anyOf: ["settings.view"],
        target: { kind: "ops", module: "releases" },
      },
      {
        id: "jobs",
        label: "Background jobs",
        anyOf: ["settings.view", "monitoring.view"],
        target: { kind: "automation", module: "jobs" },
      },
      {
        id: "alert-rules",
        label: "Alert rules",
        anyOf: ["notifications.view"],
        target: { kind: "automation", module: "rules" },
      },
      {
        id: "alert-history",
        label: "Alert history",
        anyOf: ["notifications.view"],
        target: { kind: "automation", module: "events" },
      },
    ],
  },
  {
    id: "settings",
    label: "Settings and audit",
    description: "Platform roles, approvals, announcements, system settings and audit history.",
    pages: [
      {
        id: "access",
        label: "Roles and permissions",
        anyOf: ["roles.view"],
        target: { kind: "path", path: "/platform/access" },
      },
      {
        id: "roles",
        label: "Firm and company roles",
        anyOf: ["roles.view"],
        target: { kind: "section", section: "roles" },
      },
      {
        id: "approvals",
        label: "Approvals",
        anyOf: ["approvals.view"],
        target: { kind: "section", section: "approvals" },
      },
      {
        id: "notifications",
        label: "Announcements",
        anyOf: ["notifications.view"],
        target: { kind: "section", section: "notifications" },
      },
      {
        id: "settings",
        label: "System settings",
        anyOf: ["settings.view"],
        target: { kind: "section", section: "settings" },
      },
      {
        id: "audit",
        label: "Audit log",
        anyOf: ["audit.view"],
        target: { kind: "path", path: "/platform/audit" },
      },
    ],
  },
];

export function pageVisible(page: AdminPage, permissions: readonly string[]): boolean {
  return page.anyOf.some((permission) => permissions.includes(permission));
}

/** Areas with at least one visible page; each area keeps only its visible pages. */
export function visibleAreas(permissions: readonly string[]): AdminArea[] {
  return adminAreas
    .map((area) => ({ ...area, pages: area.pages.filter((p) => pageVisible(p, permissions)) }))
    .filter((area) => area.pages.length > 0);
}

export type AdminLocation = { pathname: string; search: Record<string, unknown> };

function targetMatches(target: AdminTarget, location: AdminLocation): boolean {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const value = (key: string) => location.search[key];
  switch (target.kind) {
    case "section":
      return path === "/platform" && (value("section") ?? "overview") === target.section;
    case "billing":
      return path === "/platform/billing" && (value("view") ?? "pricing") === target.view;
    case "ops":
      return path === "/platform/operations" && (value("module") ?? "cases") === target.module;
    case "automation":
      return path === "/platform/automation" && (value("module") ?? "jobs") === target.module;
    case "path":
      return path === target.path || path.startsWith(`${target.path}/`);
  }
}

/** The area and page for the current location, or undefined outside the console. */
export function locateAdminPage(
  location: AdminLocation,
): { area: AdminArea; page: AdminPage } | undefined {
  for (const area of adminAreas) {
    const page = area.pages.find((p) => targetMatches(p.target, location));
    if (page) return { area, page };
  }
  return undefined;
}

/** Every page appears once, and no two pages share a destination. */
export function adminTargetKey(target: AdminTarget): string {
  switch (target.kind) {
    case "section":
      return `section:${target.section}`;
    case "billing":
      return `billing:${target.view}`;
    case "ops":
      return `ops:${target.module}`;
    case "automation":
      return `automation:${target.module}`;
    case "path":
      return `path:${target.path}`;
  }
}

/**
 * Legacy `?section=` values that now live on a dedicated page. The generic
 * section view redirects to the page so old links and bookmarks keep working.
 */
export const relocatedSections = {
  subscriptions: "/platform/subscriptions",
  audit: "/platform/audit",
} as const;

/** Billing console views that moved to their own page; old `?view=` links redirect there. */
export const relocatedBillingViews = { promotions: "/platform/promotions" } as const;
