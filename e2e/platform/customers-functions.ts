// In-memory organisations and overview insights for the customer-management fixtures. The SQL
// read models (permissions, demo exclusion, money visibility, filters) are tested in
// tests/integration/platform-admin-insights.sql.
import type {
  CustomerDirectory,
  CustomerProfile,
  CustomerStatus,
  OverviewInsights,
} from "../../src/lib/platform/customers";
import { fixtureIds } from "./subscription-functions";

const params = new URLSearchParams(location.search);
const billing = !params.has("nobilling");
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const rows: CustomerDirectory["rows"] = [
  ["Acme Traders", fixtureIds.acme, "retail", "Retail", "active", "growth", "active"],
  [
    "Bloom Studio",
    fixtureIds.bloom,
    "general_business",
    "General business",
    "active",
    "starter",
    "trialing",
  ],
  ["Cedar Clinic", fixtureIds.cedar, null, null, "suspended", "starter", "past_due"],
].map(([name, id, industryCode, industryName, status, planCode, sub], i) => ({
  id: id as string,
  name: name as string,
  countryCode: "GB",
  industryCode: industryCode as string | null,
  industryName: industryName as string | null,
  status: status as CustomerStatus,
  planCode: planCode as string,
  planName: planCode === "growth" ? "Growth" : "Starter",
  subscriptionStatus: sub as string,
  provider: sub === "trialing" ? "none" : "stripe",
  trialEndsAt: sub === "trialing" ? day(5) : null,
  renewsAt: sub === "active" ? day(9) : null,
  createdAt: day(-30 - i),
  members: 3 - i,
  lastSignInAt: i === 2 ? null : day(-1),
}));
// 60 extra rows exercise pagination.
for (let i = 0; i < 60; i += 1) {
  rows.push({
    ...rows[1]!,
    id: `21000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    name: `Zeta Holdings ${String(i + 1).padStart(2, "0")}`,
    createdAt: day(-100 - i),
  });
}

export async function getCustomerDirectory({
  data,
}: {
  data: {
    q: string | null;
    status: string | null;
    industry: string | null;
    plan: string | null;
    page: number;
  };
}): Promise<CustomerDirectory> {
  const q = (data.q ?? "").toLowerCase();
  const filtered = rows.filter(
    (r) =>
      (!q || r.name.toLowerCase().includes(q)) &&
      (!data.status || r.status === data.status) &&
      (!data.industry || r.industryCode === data.industry) &&
      (!data.plan || r.planCode === data.plan),
  );
  return {
    total: filtered.length,
    page: data.page,
    pageSize: 50,
    rows: filtered.slice(data.page * 50, data.page * 50 + 50),
    industries: [
      { code: "general_business", name: "General business" },
      { code: "retail", name: "Retail" },
    ],
    plans: [
      { code: "starter", name: "Starter" },
      { code: "growth", name: "Growth" },
    ],
  };
}

export async function getCustomerProfile({
  data,
}: {
  data: { companyId: string };
}): Promise<CustomerProfile> {
  const row = rows.find((r) => r.id === data.companyId);
  if (!row) throw new Error("Unknown business");
  const support = !params.has("nosupport");
  return {
    permissions: { billing, users: billing, subscriptions: true, support },
    company: {
      id: row.id,
      name: row.name,
      countryCode: "GB",
      baseCurrency: "GBP",
      industryCode: row.industryCode,
      industryName: row.industryName,
      isDemo: false,
      createdAt: row.createdAt,
      archivedAt: null,
      status: row.status === "demo" ? "active" : row.status,
      createdByName: "Alex Owner",
    },
    members: [
      {
        userId: "u1",
        name: "Alex Owner",
        email: billing ? "alex@acme.test" : null,
        role: "owner",
        status: "active",
        joinedAt: day(-30),
        lastSignInAt: billing ? day(-1) : null,
        mfa: billing ? true : null,
      },
      {
        userId: "u2",
        name: "Sam Bookkeeper",
        email: billing ? "sam@acme.test" : null,
        role: "accountant",
        status: "active",
        joinedAt: day(-20),
        lastSignInAt: null,
        mfa: billing ? false : null,
      },
    ],
    subscription: {
      planCode: row.planCode ?? "starter",
      planName: row.planName,
      status: row.subscriptionStatus ?? "trialing",
      interval: "month",
      provider: row.provider ?? "none",
      trialEndsAt: row.trialEndsAt,
      renewsAt: row.renewsAt,
      cancelAtPeriodEnd: false,
      currency: billing ? "GBP" : null,
      amountMinor: billing ? 2900 : null,
      activeAddons: 1,
      openOffer: "pending",
    },
    usage: [
      {
        metric: "invoices_per_month",
        label: "Invoices per month",
        periodStart: day(-1).slice(0, 10),
        quantity: 1234,
      },
    ],
    supportCases: support
      ? [
          {
            id: "c1",
            subject: "Bank feed stopped",
            status: "open",
            createdAt: day(-2),
            openedByName: "Riya Support",
          },
        ]
      : null,
    supportGrants: support
      ? [
          {
            id: "g1",
            userName: "Riya Support",
            reason: "Investigate bank feed",
            createdAt: day(-2),
            expiresAt: day(-2),
            revokedAt: null,
            active: false,
          },
        ]
      : null,
    activity: [
      {
        type: "activated",
        fromStatus: "trialing",
        toStatus: "active",
        source: "provider",
        at: day(-10),
      },
    ],
    audit: [
      {
        id: 1,
        action: "subscription.extend_trial",
        entityType: "company_subscription",
        reason: "Onboarding help",
        actor: "Priya Owner",
        at: day(-12),
      },
    ],
  };
}

export async function getOverviewInsights(): Promise<OverviewInsights> {
  if (params.has("insightsfail")) throw new Error("Insights unavailable");
  const quiet = params.has("quiet");
  return {
    measuredAt: day(0),
    billingVisible: billing,
    trials: { active: 12, endingIn7Days: 4, converted90: 3, expired90: 7 },
    churn: { paidActive: 95, cancelled30: 5, scheduledToCancel: 2 },
    renewals: [
      {
        companyId: fixtureIds.acme,
        companyName: "Acme Traders",
        planCode: "growth",
        interval: "month",
        renewsAt: day(9),
        provider: "stripe",
        currency: billing ? "GBP" : null,
        amountMinor: billing ? 2900 : null,
      },
    ],
    renewalsIn14Days: 1,
    paymentFailures: {
      failed30: 6,
      pastDue: quiet
        ? []
        : [
            {
              companyId: fixtureIds.cedar,
              companyName: "Cedar Clinic",
              planCode: "starter",
              provider: "stripe",
              since: day(-3),
              currency: billing ? "GBP" : null,
              amountMinor: billing ? 1500 : null,
            },
          ],
    },
    statuses: { active: 95, trialing: 12, past_due: 1 },
    industries: [
      { code: "retail", name: "Retail", businesses: 40 },
      { code: "general_business", name: "General business", businesses: 70 },
    ],
    adoption: {
      periodStart: day(0).slice(0, 10),
      activeBusinesses: 110,
      metrics: [
        {
          metric: "invoices_per_month",
          label: "Invoices per month",
          businesses: 80,
          quantity: 5000,
        },
      ],
    },
    alerts: quiet
      ? {
          openIncidents: 0,
          openAlerts: 0,
          failedJobs24h: 0,
          failedWebhooks: 0,
          pendingApprovals: 0,
          openServiceCases: 0,
        }
      : {
          openIncidents: 1,
          openAlerts: 0,
          failedJobs24h: 2,
          failedWebhooks: 3,
          pendingApprovals: null,
          openServiceCases: 4,
        },
  };
}
