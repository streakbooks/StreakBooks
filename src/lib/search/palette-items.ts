import { CREATE_ACTIONS } from "@/lib/create-new/registry";
import { visibleOrderQueues } from "@/lib/purchases/order-queues";
import { createNavTarget } from "@/lib/create-new/menu";
import type { Permission } from "@/lib/permissions";
import { REPORT_CATALOG } from "@/lib/reports/catalog";
import {
  destinationEnabled,
  visiblePrimaryNavigation,
  visibleLauncherNavigation,
  type NavigationFeatures,
} from "@/lib/nav";

export type PaletteAction = {
  id: string;
  group: "Create" | "Go to" | "Reports";
  label: string;
  keywords: string;
  href: string;
  permission?: Permission;
  search?: Record<string, string>;
};

const CREATE: PaletteAction[] = CREATE_ACTIONS.flatMap((action) => {
  if (action.availability !== "ready" || !action.route) return [];
  const target = createNavTarget(action);
  if (target.kind !== "route") return [];
  return [
    {
      id:
        action.id === "reimbursement"
          ? "new-expense-claim"
          : `new-${action.id.replaceAll("_", "-")}`,
      group: "Create" as const,
      label: `New ${action.label}`,
      keywords: [action.group, ...action.aliases].join(" "),
      href: target.to,
      permission: action.permission,
      ...(target.search
        ? {
            search: Object.fromEntries(
              Object.entries(target.search).map(([k, v]) => [k, String(v)]),
            ),
          }
        : {}),
    },
  ];
});

function buildNavigationActions(
  can: (permission: Permission) => boolean,
  options: NavigationFeatures,
): PaletteAction[] {
  const byPath = new Map<string, PaletteAction>();
  for (const menu of visiblePrimaryNavigation(can, options)) {
    for (const entry of menu.entries) {
      const permission = entry.permission ?? menu.permission;
      if (!byPath.has(entry.to))
        byPath.set(entry.to, {
          id: `nav-${entry.to}`,
          group: "Go to",
          label: entry.label === "Overview" ? `${menu.label} overview` : entry.label,
          keywords: `${menu.label} ${entry.label}`,
          href: entry.to,
          ...(permission ? { permission } : {}),
        });
    }
  }
  for (const item of visibleLauncherNavigation(can)) {
    if (!byPath.has(item.to))
      byPath.set(item.to, {
        id: `nav-${item.to}`,
        group: "Go to",
        label: item.label,
        keywords: `${item.description} ${item.label}`,
        href: item.to,
        ...(item.permission ? { permission: item.permission } : {}),
      });
  }
  // Useful deep links without a dedicated primary-menu row.
  byPath.set("/sales/orders", {
    id: "nav-sales-orders",
    group: "Go to",
    label: "Sales orders",
    keywords: "customer order confirmation draft invoice sales",
    href: "/sales/orders",
    permission: "sales.view",
  });
  byPath.set("/accounting?tab=deferrals", {
    id: "nav-deferrals",
    group: "Go to",
    label: "Prepayments & deferred income",
    keywords: "recognition prepaid expense deferred revenue schedule accounting",
    href: "/accounting",
    permission: "accounting.view",
    search: { tab: "deferrals" },
  });
  const payments = byPath.get("/purchases/payments");
  if (payments) {
    byPath.set(payments.href + "?queue=unallocated", {
      ...payments,
      id: "payments-unallocated",
      label: "Unallocated supplier payments",
      keywords: "purchases unapplied balances supplier advances overpayments",
      search: { queue: "unallocated" },
    });
  }
  const orders = byPath.get("/purchases/orders");
  if (orders) {
    byPath.set(orders.href + "?queue=pending", {
      ...orders,
      id: "orders-pending",
      label: "Purchase orders awaiting approval",
      keywords: "purchases pending reviews approvals",
      search: { queue: "pending" },
    });
    for (const [queue, label] of visibleOrderQueues(options.inspectionEnabled)) {
      byPath.set(`${orders.href}?queue=${queue}`, {
        ...orders,
        id: `orders-${queue}`,
        label,
        search: { queue },
        keywords: `Purchases purchase orders receiving ${label}`,
      });
    }
  }
  return [...byPath.values()];
}

export function buildPaletteActions(
  can: (permission: Permission) => boolean,
  options: NavigationFeatures = {},
): PaletteAction[] {
  return [
    ...CREATE,
    ...buildNavigationActions(can, options),
    ...REPORT_CATALOG.filter((r) => r.status === "ready" && r.runner !== "link").map<PaletteAction>(
      (r) => ({
        id: `report-${r.id}`,
        group: "Reports",
        label: r.title,
        keywords: r.tags.join(" "),
        href: `/reports/${r.id}`,
        permission: "reports.view",
      }),
    ),
  ].filter(
    (action) =>
      (!action.permission || can(action.permission)) && destinationEnabled(action.href, options),
  );
}

/** Case-insensitive match on label and keywords; all words must appear. Empty query returns nothing. */
export function filterPaletteActions(actions: PaletteAction[], query: string): PaletteAction[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return actions.filter((a) => {
    const hay = `${a.label} ${a.keywords}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** What to show before the user types: the create shortcuts, then the main pages. */
export function suggestedPaletteActions(actions: PaletteAction[]): PaletteAction[] {
  return [
    ...actions.filter((a) => a.group === "Create").slice(0, 5),
    ...actions.filter((a) => a.group === "Go to").slice(0, 6),
  ];
}
