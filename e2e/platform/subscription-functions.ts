// In-memory adapter for the subscription console fixture. Authorization, MFA and the SQL
// rules are tested in tests/integration/platform-subscription-console.sql; these stubs mirror
// the RPC preconditions so the UI can be exercised end to end in a browser.
const params = new URLSearchParams(location.search);
const day = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * day).toISOString();
type Sub = {
  companyId: string;
  companyName: string;
  countryCode: string;
  planCode: string;
  status: string;
  provider: "none" | "stripe" | "razorpay";
  providerSubscriptionId: string | null;
  billingInterval: "month" | "year";
  currency: string;
  unitAmountMinor: number | null;
  startedAt: string;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  grant: { planCode: string; endsAt: string | null; lifetime: boolean; reason: string } | null;
};
export const fixtureIds = {
  acme: "20000000-0000-4000-8000-0000000000a1",
  bloom: "20000000-0000-4000-8000-0000000000b1",
  cedar: "20000000-0000-4000-8000-0000000000c1",
};
const subs: Sub[] = params.has("nosubs")
  ? []
  : [
      {
        companyId: fixtureIds.acme,
        companyName: "Acme Traders",
        countryCode: "GB",
        planCode: "growth",
        status: "active",
        provider: params.has("razorpay") ? "razorpay" : "stripe",
        providerSubscriptionId: "sub_acme_123",
        billingInterval: "month",
        currency: "GBP",
        unitAmountMinor: 3000,
        startedAt: at(-60),
        trialStartedAt: null,
        trialEndsAt: null,
        currentPeriodEnd: at(10),
        cancelAtPeriodEnd: false,
        grant: null,
      },
      {
        companyId: fixtureIds.bloom,
        companyName: "Bloom Studio",
        countryCode: "IN",
        planCode: "starter",
        status: "trialing",
        provider: "none",
        providerSubscriptionId: null,
        billingInterval: "year",
        currency: "INR",
        unitAmountMinor: null,
        startedAt: at(-4),
        trialStartedAt: at(-4),
        trialEndsAt: at(3),
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        grant: null,
      },
      {
        companyId: fixtureIds.cedar,
        companyName: "Cedar Clinic",
        countryCode: "AU",
        planCode: "starter",
        status: "paused",
        provider: "none",
        providerSubscriptionId: null,
        billingInterval: "month",
        currency: "AUD",
        unitAmountMinor: 2000,
        startedAt: at(-200),
        trialStartedAt: null,
        trialEndsAt: null,
        currentPeriodEnd: at(20),
        cancelAtPeriodEnd: false,
        grant: null,
      },
    ];
const plans = [
  { code: "starter", name: "Starter", pricingSource: "price_book" },
  { code: "growth", name: "Growth", pricingSource: "price_book" },
  { code: "legacy_plus", name: "Legacy Plus", pricingSource: "legacy" },
];
const prices: Record<string, Record<string, number>> = {
  starter: { month: 1500, year: 15000 },
  growth: { month: 3000, year: 30000 },
};
const events: Record<
  string,
  {
    id: number;
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    source: string;
    reason: string | null;
    occurredAt: string;
  }[]
> = {};
const audit: Record<string, { id: number; action: string; reason: string; createdAt: string }[]> =
  {};
let seq = 1;
function record(
  companyId: string,
  action: string,
  reason: string,
  from: string | null,
  to: string | null,
) {
  (events[companyId] ??= []).unshift({
    id: seq,
    eventType: action,
    fromStatus: from,
    toStatus: to,
    source: "platform",
    reason,
    occurredAt: new Date().toISOString(),
  });
  (audit[companyId] ??= []).unshift({
    id: seq,
    action: `subscription.${action}`,
    reason,
    createdAt: new Date().toISOString(),
  });
  seq += 1;
}
const find = (companyId: string) => {
  const sub = subs.find((s) => s.companyId === companyId);
  if (!sub) throw new Error("Unknown company");
  return sub;
};
const renews = (s: Sub) => (s.status === "trialing" ? s.trialEndsAt : s.currentPeriodEnd);
const row = (s: Sub) => ({
  ...s,
  planName: plans.find((p) => p.code === s.planCode)?.name ?? s.planCode,
  renewsAt: renews(s),
  pausedAt: null,
  scheduledPlanCode: null,
  scheduledAt: null,
  complimentaryGrant: !!s.grant,
  lastPaymentAt: s.companyId === fixtureIds.acme ? at(-20) : null,
  lastPaymentStatus: s.companyId === fixtureIds.acme ? "succeeded" : null,
  updatedAt: at(-1),
});

export async function listPlatformSubscriptions({
  data,
}: {
  data: {
    search: string;
    status: string | null;
    plan: string | null;
    provider: string | null;
    sort: string;
    dir: string;
    page: number;
  };
}) {
  if (params.has("listerror"))
    throw new Error(
      "Platform permission subscriptions.view and an active MFA session are required",
    );
  const term = data.search.toLowerCase();
  const searched = subs.filter(
    (s) =>
      !term ||
      s.companyName.toLowerCase().includes(term) ||
      (s.providerSubscriptionId ?? "").includes(term),
  );
  const filtered = searched.filter(
    (s) =>
      (!data.status || s.status === data.status) &&
      (!data.plan || s.planCode === data.plan) &&
      (!data.provider || s.provider === data.provider),
  );
  const key = (s: Sub) => (data.sort === "company" ? s.companyName : (renews(s) ?? "9999"));
  filtered.sort((a, b) => key(a).localeCompare(key(b)) * (data.dir === "desc" ? -1 : 1));
  const pageSize = 2;
  const statusCounts: Record<string, number> = {};
  for (const s of searched) statusCounts[s.status] = (statusCounts[s.status] ?? 0) + 1;
  return {
    rows: filtered.slice(data.page * pageSize, (data.page + 1) * pageSize).map(row),
    total: filtered.length,
    pageSize,
    statusCounts,
    plans,
  };
}

export async function getPlatformSubscriptionHistory({ data }: { data: { companyId: string } }) {
  find(data.companyId);
  const acme = data.companyId === fixtureIds.acme;
  return {
    events: events[data.companyId] ?? [],
    usage: acme ? [{ metric: "invoices", periodStart: "2026-11-01", quantity: 180 }] : [],
    features: [
      { key: "invoices", label: "Invoices per month" },
      { key: "projects", label: "Projects" },
    ],
    activePlans: plans,
    billingVisible: !params.has("viewonly"),
    payments: params.has("viewonly")
      ? null
      : acme
        ? [
            {
              id: "p1",
              provider: "stripe",
              mode: "live",
              providerPaymentId: "pi_acme_1",
              currency: "GBP",
              amountMinor: 3000,
              refundedMinor: 0,
              status: "succeeded",
              method: "card",
              planCode: "growth",
              periodStart: at(-20),
              periodEnd: at(10),
              invoiceIssueError: null,
              paidAt: at(-20),
            },
          ]
        : [],
    invoices: params.has("viewonly")
      ? null
      : acme
        ? [
            {
              id: "i1",
              invoiceNumber: "SB-2026-0001",
              status: "paid",
              currency: "GBP",
              subtotalMinor: 2500,
              taxMinor: 500,
              totalMinor: 3000,
              creditedMinor: 0,
              planCode: "growth",
              periodStart: null,
              periodEnd: null,
              issuedAt: at(-20),
            },
          ]
        : [],
    refunds: params.has("viewonly") ? null : [],
    providerEvents: params.has("viewonly")
      ? null
      : acme
        ? [{ id: "e1", provider: "stripe", eventType: "invoice.paid", createdAt: at(-20) }]
        : [],
  };
}

export async function getPlatformSubscriptionAdminDetail({
  data,
}: {
  data: { companyId: string };
}) {
  const s = find(data.companyId);
  return {
    company: { id: s.companyId, name: s.companyName, countryCode: s.countryCode, isDemo: false },
    subscription: {
      companyId: s.companyId,
      planCode: s.planCode,
      status: s.status,
      provider: s.provider,
      providerSubscriptionId: s.providerSubscriptionId,
      billingInterval: s.billingInterval,
      currency: s.currency,
      unitAmountMinor: s.unitAmountMinor,
      trialStartedAt: s.trialStartedAt,
      trialEndsAt: s.trialEndsAt,
      currentPeriodEnd: s.currentPeriodEnd,
      cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      startedAt: s.startedAt,
      updatedAt: at(-1),
    },
    activeGrant: s.grant
      ? {
          id: "g1",
          planCode: s.grant.planCode,
          status: "active",
          startsAt: at(0),
          endsAt: s.grant.endsAt,
          lifetime: s.grant.lifetime,
          reason: s.grant.reason,
          notes: "",
        }
      : null,
    entitlementOverrides: [],
    winningEntitlements: {
      invoices: { allowed: true, limit: 100, source: "plan" },
      projects: {
        allowed: s.status !== "paused",
        limit: null,
        source: s.status === "paused" ? "suspension" : "plan",
      },
    },
    audit: audit[s.companyId] ?? [],
  };
}

export async function extendPlatformCompanyTrial({
  data,
}: {
  data: { companyId: string; extraDays: number; reason: string };
}) {
  if (params.has("actionerror"))
    throw new Error("Manual trial grants are disabled by trial policy");
  const s = find(data.companyId);
  if (s.provider !== "none") throw new Error("This company has a provider subscription.");
  const previousEndsAt = s.trialEndsAt;
  const base = s.status === "trialing" && s.trialEndsAt ? Date.parse(s.trialEndsAt) : Date.now();
  s.trialEndsAt = new Date(base + data.extraDays * day).toISOString();
  const from = s.status;
  s.status = "trialing";
  record(s.companyId, "trial_extended", data.reason, from, "trialing");
  return { ok: true as const, trialEndsAt: s.trialEndsAt, previousEndsAt };
}
export async function endPlatformCompanyTrial({
  data,
}: {
  data: { companyId: string; reason: string };
}) {
  const s = find(data.companyId);
  if (s.status !== "trialing" || s.provider !== "none")
    throw new Error("No no-card trial to end for this company");
  s.status = "expired";
  s.trialEndsAt = new Date().toISOString();
  record(s.companyId, "trial_expired", data.reason, "trialing", "expired");
  return { ok: true as const };
}
export async function grantPlatformSubscriptionAccess({
  data,
}: {
  data: {
    companyId: string;
    planCode: string;
    endsAt: string | null;
    lifetime: boolean;
    reason: string;
    acknowledgePaidOverlap: boolean;
  };
}) {
  const s = find(data.companyId);
  if (
    s.provider !== "none" &&
    ["active", "trialing", "past_due", "paused"].includes(s.status) &&
    !data.acknowledgePaidOverlap
  )
    throw new Error("This company has an active paid provider subscription (stripe).");
  s.grant = {
    planCode: data.planCode,
    endsAt: data.endsAt,
    lifetime: data.lifetime,
    reason: data.reason,
  };
  record(s.companyId, "access_granted", data.reason, null, null);
  return { ok: true as const, grantId: "g1", paidOverlap: s.provider !== "none" };
}
export async function revokePlatformSubscriptionAccess({
  data,
}: {
  data: { companyId: string; reason: string };
}) {
  const s = find(data.companyId);
  if (!s.grant) throw new Error("No active complimentary grant for this company");
  s.grant = null;
  record(s.companyId, "access_revoked", data.reason, null, null);
  return { ok: true as const, grantId: "g1" };
}
export async function setPlatformEntitlementLimit({
  data,
}: {
  data: { companyId: string; feature: string; limitValue: number; reason: string };
}) {
  find(data.companyId);
  record(data.companyId, "limit_set", data.reason, null, null);
  return { ok: true as const, id: "o1" };
}
export async function pauseSubscription({ data }: { data: { companyId: string; reason: string } }) {
  const s = find(data.companyId);
  if (!["trialing", "active"].includes(s.status) || s.provider !== "none")
    throw new Error("Only a trial or active subscription can be paused");
  record(s.companyId, "paused", data.reason, s.status, "paused");
  s.status = "paused";
  return { ok: true as const };
}
export async function resumeSubscription({
  data,
}: {
  data: { companyId: string; reason: string };
}) {
  const s = find(data.companyId);
  if (s.status !== "paused") throw new Error("The subscription is not paused");
  s.status = "active";
  record(s.companyId, "resumed", data.reason, "paused", "active");
  return { ok: true as const };
}

export async function platformCancelSubscription({
  data,
}: {
  data: { companyId: string; timing: "now" | "period_end"; reason: string };
}) {
  const s = find(data.companyId);
  if (s.cancelAtPeriodEnd) throw new Error("Cancellation is already scheduled.");
  if (s.provider !== "none" && data.timing === "now")
    throw new Error("Card and mandate subscriptions end at the period end.");
  if (params.has("providererror") && s.provider !== "none")
    throw new Error("The payment provider did not cancel the subscription: card_declined");
  if (data.timing === "now") {
    record(s.companyId, "cancelled", data.reason, s.status, "cancelled");
    s.status = "cancelled";
    return {
      status: "effective" as const,
      effectiveAt: new Date().toISOString(),
      provider: null,
      reversible: true,
    };
  }
  s.cancelAtPeriodEnd = true;
  record(s.companyId, "cancellation_scheduled", data.reason, s.status, s.status);
  return {
    status: "scheduled" as const,
    effectiveAt: renews(s) ?? new Date().toISOString(),
    provider: s.provider === "none" ? null : s.provider,
    reversible: s.provider !== "razorpay",
  };
}
export async function platformReverseCancellation({
  data,
}: {
  data: { companyId: string; reason: string };
}) {
  const s = find(data.companyId);
  if (!s.cancelAtPeriodEnd) throw new Error("No cancellation is scheduled");
  if (s.provider === "razorpay")
    throw new Error("This payment provider cannot undo a cancellation.");
  s.cancelAtPeriodEnd = false;
  record(s.companyId, "cancellation_reversed", data.reason, s.status, s.status);
  return { status: "reversed" as const };
}
export async function platformChangeTrialPlan({
  data,
}: {
  data: { companyId: string; planCode: string; interval: "month" | "year"; reason: string };
}) {
  const s = find(data.companyId);
  if (s.provider !== "none" || s.status !== "trialing")
    throw new Error("Only a no-card trial can change plan here.");
  const amount = prices[data.planCode]?.[data.interval];
  if (amount == null) throw new Error("That plan is not on sale");
  const from = s.planCode;
  s.planCode = data.planCode;
  s.billingInterval = data.interval;
  s.unitAmountMinor = amount;
  record(s.companyId, "plan_changed", data.reason, s.status, s.status);
  void from;
  return {
    planCode: data.planCode,
    planName: plans.find((p) => p.code === data.planCode)?.name ?? data.planCode,
    interval: data.interval,
    currency: s.currency,
    amountMinor: amount,
    trialEndsAt: s.trialEndsAt,
  };
}
