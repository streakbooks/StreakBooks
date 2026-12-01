/**
 * Platform customer management and overview insights read models. The database decides what
 * each staff member may see (businesses.view, users.view, billing.view, support.view); fields a
 * caller may not see arrive as null and the pages say so instead of guessing.
 */

export const customerStatuses = ["active", "inactive", "suspended", "archived", "demo"] as const;
export type CustomerStatus = (typeof customerStatuses)[number];
export const customerStatusLabels: Record<CustomerStatus, string> = {
  active: "Active",
  inactive: "Inactive",
  suspended: "Suspended",
  archived: "Archived",
  demo: "Demo",
};
export const customerStatusBadge: Record<CustomerStatus, string> = {
  active: "active",
  inactive: "inactive",
  suspended: "pending",
  archived: "archived",
  demo: "draft",
};

export type DirectoryRow = {
  id: string;
  name: string;
  countryCode: string;
  industryCode: string | null;
  industryName: string | null;
  status: CustomerStatus;
  planCode: string | null;
  planName: string | null;
  subscriptionStatus: string | null;
  provider: string | null;
  trialEndsAt: string | null;
  renewsAt: string | null;
  createdAt: string;
  members: number;
  lastSignInAt: string | null;
};
export type CustomerDirectory = {
  total: number;
  page: number;
  pageSize: number;
  rows: DirectoryRow[];
  industries: { code: string; name: string }[];
  plans: { code: string; name: string }[];
};

export type CustomerProfile = {
  permissions: { billing: boolean; users: boolean; subscriptions: boolean; support: boolean };
  company: {
    id: string;
    name: string;
    countryCode: string;
    baseCurrency: string;
    industryCode: string | null;
    industryName: string | null;
    isDemo: boolean;
    createdAt: string;
    archivedAt: string | null;
    status: Exclude<CustomerStatus, "demo">;
    createdByName: string | null;
  };
  members: {
    userId: string;
    name: string | null;
    email: string | null;
    role: string;
    status: string;
    joinedAt: string;
    lastSignInAt: string | null;
    mfa: boolean | null;
  }[];
  subscription: {
    planCode: string;
    planName: string | null;
    status: string;
    interval: "month" | "year";
    provider: string;
    trialEndsAt: string | null;
    renewsAt: string | null;
    cancelAtPeriodEnd: boolean;
    currency: string | null;
    amountMinor: number | null;
    activeAddons: number;
    openOffer: string | null;
  } | null;
  usage: { metric: string; label: string; periodStart: string; quantity: number }[];
  supportCases:
    | {
        id: string;
        subject: string;
        status: string;
        createdAt: string;
        openedByName: string | null;
      }[]
    | null;
  supportGrants:
    | {
        id: string;
        userName: string | null;
        reason: string;
        createdAt: string;
        expiresAt: string;
        revokedAt: string | null;
        active: boolean;
      }[]
    | null;
  activity: {
    type: string;
    fromStatus: string | null;
    toStatus: string | null;
    source: string;
    at: string;
  }[];
  audit: {
    id: number;
    action: string;
    entityType: string;
    reason: string;
    actor: string | null;
    at: string;
  }[];
};

export type OverviewInsights = {
  measuredAt: string;
  billingVisible: boolean;
  trials: { active: number; endingIn7Days: number; converted90: number; expired90: number };
  churn: { paidActive: number; cancelled30: number; scheduledToCancel: number };
  renewals: {
    companyId: string;
    companyName: string;
    planCode: string;
    interval: string;
    renewsAt: string;
    provider: string;
    currency: string | null;
    amountMinor: number | null;
  }[];
  renewalsIn14Days: number;
  paymentFailures: {
    failed30: number;
    pastDue: {
      companyId: string;
      companyName: string;
      planCode: string;
      provider: string;
      since: string;
      currency: string | null;
      amountMinor: number | null;
    }[];
  };
  statuses: Record<string, number>;
  industries: { code: string; name: string; businesses: number }[];
  adoption: {
    periodStart: string;
    activeBusinesses: number;
    metrics: { metric: string; label: string; businesses: number; quantity: number }[];
  };
  alerts: {
    openIncidents: number;
    openAlerts: number;
    failedJobs24h: number;
    failedWebhooks: number;
    pendingApprovals: number | null;
    openServiceCases: number | null;
  };
};

/** Whole-number percentage from integer counts, or null when there is nothing to divide by. */
export function percent(part: number, whole: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return Math.round((part * 1000) / whole) / 10;
}

/** Trial conversion over trials that ended (converted or expired) in the window. */
export function trialConversion(t: Pick<OverviewInsights["trials"], "converted90" | "expired90">) {
  return percent(t.converted90, t.converted90 + t.expired90);
}

/** Paid churn over the last 30 days against the paid base (today's paid plus those who left). */
export function churnRate(c: Pick<OverviewInsights["churn"], "paidActive" | "cancelled30">) {
  return percent(c.cancelled30, c.paidActive + c.cancelled30);
}

export type AlertItem = { key: string; label: string; count: number; tone: "danger" | "warning" };
/** Operational alerts worth attention, most serious first; zero counts are left out. */
export function alertItems(a: OverviewInsights["alerts"], pastDue: number): AlertItem[] {
  const items: (AlertItem | null)[] = [
    a.openIncidents > 0
      ? { key: "incidents", label: "Open incidents", count: a.openIncidents, tone: "danger" }
      : null,
    a.failedWebhooks > 0
      ? {
          key: "webhooks",
          label: "Payment provider events failed",
          count: a.failedWebhooks,
          tone: "danger",
        }
      : null,
    a.openAlerts > 0
      ? { key: "alerts", label: "Unresolved alerts", count: a.openAlerts, tone: "warning" }
      : null,
    a.failedJobs24h > 0
      ? {
          key: "jobs",
          label: "Background jobs failed (24 hours)",
          count: a.failedJobs24h,
          tone: "warning",
        }
      : null,
    pastDue > 0
      ? { key: "pastDue", label: "Subscriptions past due", count: pastDue, tone: "warning" }
      : null,
    a.pendingApprovals
      ? {
          key: "approvals",
          label: "Approvals waiting",
          count: a.pendingApprovals,
          tone: "warning",
        }
      : null,
    a.openServiceCases
      ? {
          key: "cases",
          label: "Open service cases",
          count: a.openServiceCases,
          tone: "warning",
        }
      : null,
  ];
  return items.filter((i): i is AlertItem => i !== null);
}

export type CustomerListSearch = {
  q?: string | undefined;
  status?: CustomerStatus | undefined;
  industry?: string | undefined;
  plan?: string | undefined;
  page?: number | undefined;
};
const codePattern = /^[a-z][a-z0-9_]{1,39}$/;
export function parseCustomerListSearch(raw: Record<string, unknown>): CustomerListSearch {
  const rawQ = raw["q"];
  const q = typeof rawQ === "string" && rawQ.trim() ? rawQ.trim().slice(0, 80) : undefined;
  const status = customerStatuses.find((s) => s === raw["status"]);
  const industry =
    typeof raw["industry"] === "string" && codePattern.test(raw["industry"])
      ? raw["industry"]
      : undefined;
  const plan =
    typeof raw["plan"] === "string" && codePattern.test(raw["plan"]) ? raw["plan"] : undefined;
  const pageNumber = Number(raw["page"]);
  const page =
    Number.isInteger(pageNumber) && pageNumber > 0 && pageNumber < 10_000 ? pageNumber : undefined;
  return {
    ...(q ? { q } : {}),
    ...(status ? { status } : {}),
    ...(industry ? { industry } : {}),
    ...(plan ? { plan } : {}),
    ...(page ? { page } : {}),
  };
}

export const customerTabs = ["overview", "team", "usage", "support", "activity"] as const;
export type CustomerTab = (typeof customerTabs)[number];
export function parseCustomerDetailSearch(raw: Record<string, unknown>): {
  tab?: Exclude<CustomerTab, "overview"> | undefined;
} {
  const tab = customerTabs.find(
    (t): t is Exclude<CustomerTab, "overview"> => t === raw["tab"] && t !== "overview",
  );
  return tab ? { tab } : {};
}
