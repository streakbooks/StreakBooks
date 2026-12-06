// In-memory promotions for the Promotions fixtures. The SQL rules (permissions, MFA, eligibility
// in billing.coupon_evaluation, suspend/resume, locked terms, audit) are tested in
// tests/integration/platform-promotions.sql and billing-07-coupons.sql; these stubs mirror the
// refusals so the workspace can be exercised in a browser.
import type { Promotion, PromotionsData } from "../../src/lib/platform/promotions";
import { fixtureIds } from "./subscription-functions";

const params = new URLSearchParams(location.search);
const canManage = !params.has("readonly") && !params.has("viewonly");
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const now = () => new Date().toISOString();
const businesses = [
  {
    id: fixtureIds.acme,
    name: "Acme Traders",
    countryCode: "GB",
    industryCode: "general_business",
    isDemo: false,
  },
  {
    id: fixtureIds.bloom,
    name: "Bloom Studio",
    countryCode: "GB",
    industryCode: "general_business",
    isDemo: false,
  },
  {
    id: fixtureIds.cedar,
    name: "Cedar Clinic",
    countryCode: "IN",
    industryCode: "retail",
    isDemo: false,
  },
];
type Row = Omit<Promotion, "status" | "companies"> & { companyIds: string[] };
const base: Omit<Row, "code" | "name"> = {
  kind: "percent",
  percentBps: 1000,
  amountMinor: 0,
  amountCurrency: null,
  durationType: "once",
  durationMonths: null,
  intervals: "any",
  planCodes: null,
  countries: null,
  industries: null,
  companyIds: [],
  startsOn: null,
  endsOn: null,
  maxRedemptions: null,
  redemptionCount: 0,
  perAccountLimit: 1,
  minPurchaseMinor: null,
  minPurchaseCurrency: null,
  isActive: true,
  suspendedAt: null,
  suspendedReason: null,
  updatedAt: now(),
  reserved: 0,
  termsLocked: false,
  mappings: [],
};
const rows: Row[] = [
  {
    ...base,
    code: "SPRING10",
    name: "Spring 10% off",
    maxRedemptions: 100,
    redemptionCount: 2,
    reserved: 1,
    termsLocked: true,
    mappings: [{ provider: "stripe", mode: "test", currency: "USD", couponId: "co_spring10" }],
  },
  {
    ...base,
    code: "WINBACK5",
    name: "Win-back",
    kind: "amount",
    percentBps: 0,
    amountMinor: 500,
    amountCurrency: "USD",
    durationType: "repeating",
    durationMonths: 3,
    companyIds: [fixtureIds.bloom],
    isActive: false,
    suspendedAt: now(),
    suspendedReason: "Fraud review",
  },
  {
    ...base,
    code: "SUMMER25",
    name: "Summer",
    percentBps: 2500,
    startsOn: day(-60),
    endsOn: day(-1),
    isActive: false,
  },
  {
    ...base,
    code: "OLDTRIAL",
    name: "Old trial extension",
    kind: "extra_trial_days",
    percentBps: 0,
    isActive: false,
  },
];
const redemptions: PromotionsData["redemptions"] = [
  {
    id: "40000000-0000-4000-8000-000000000001",
    offerCode: "SPRING10",
    companyId: fixtureIds.acme,
    companyName: "Acme Traders",
    status: "redeemed",
    discountMinor: 290,
    currency: "USD",
    createdAt: now(),
    redeemedAt: now(),
  },
];
const history: PromotionsData["history"] = [
  {
    id: 1,
    action: "coupon.suspended",
    code: "WINBACK5",
    reason: "Fraud review",
    actor: "Priya Owner",
    at: now(),
  },
];
let seq = 2;
const log = (action: string, code: string, reason: string) =>
  history.unshift({ id: ++seq, action, code, reason, actor: "Priya Owner", at: now() });
const requireManage = () => {
  if (!canManage) throw new Error("You do not have permission to manage billing.");
};
const statusOf = (r: Row): Promotion["status"] => {
  const today = day(0);
  if (!r.isActive && r.suspendedAt) return "suspended";
  if (!r.isActive) return "inactive";
  if (r.kind !== "percent" && r.kind !== "amount") return "legacy";
  if (r.endsOn && r.endsOn < today) return "expired";
  if (r.startsOn && r.startsOn > today) return "scheduled";
  if (r.maxRedemptions != null && r.redemptionCount >= r.maxRedemptions) return "exhausted";
  return "active";
};

export async function getPromotions(): Promise<PromotionsData> {
  return JSON.parse(
    JSON.stringify({
      canManage,
      today: day(0),
      plans: [
        { code: "starter", name: "Starter", isActive: true },
        { code: "growth", name: "Growth", isActive: true },
      ],
      industries: [
        { code: "general_business", name: "General business", status: "active" },
        { code: "retail", name: "Retail", status: "active" },
      ],
      currencies: ["GBP", "INR", "USD"],
      countries: [
        { code: "GB", name: "United Kingdom" },
        { code: "IN", name: "India" },
        { code: "IE", name: "Ireland" },
      ],
      promotions: rows.map(({ companyIds, ...r }) => ({
        ...r,
        companies: businesses
          .filter((b) => companyIds.includes(b.id))
          .map((b) => ({ id: b.id, name: b.name })),
        status: statusOf({ ...r, companyIds }),
      })),
      redemptions,
      history,
    }),
  ) as PromotionsData;
}

export async function saveCoupon({
  data,
}: {
  data: {
    code: string;
    name: string;
    kind: "percent" | "amount";
    percentBps: number;
    amountMinor: number;
    amountCurrency: string;
    durationType: "once" | "repeating" | "forever";
    durationMonths: number | null;
    intervals: "any" | "month" | "year";
    planCodes: string[];
    countries: string[];
    startsOn: string;
    endsOn: string;
    maxRedemptions: number | null;
    perAccountLimit: number | null;
    minPurchaseMinor: number | null;
    minPurchaseCurrency: string;
    active: boolean;
    reason: string;
  };
}) {
  requireManage();
  const existing = rows.find((r) => r.code === data.code);
  const terms = {
    kind: data.kind,
    percentBps: data.kind === "percent" ? data.percentBps : 0,
    amountMinor: data.kind === "amount" ? data.amountMinor : 0,
    amountCurrency: data.kind === "amount" ? data.amountCurrency : null,
    durationType: data.durationType,
    durationMonths: data.durationMonths,
  };
  if (
    existing?.termsLocked &&
    JSON.stringify(terms) !==
      JSON.stringify({
        kind: existing.kind,
        percentBps: existing.percentBps,
        amountMinor: existing.amountMinor,
        amountCurrency: existing.amountCurrency,
        durationType: existing.durationType,
        durationMonths: existing.durationMonths,
      })
  ) {
    throw new Error("This code has been used, so its discount cannot change. Create a new code.");
  }
  const values = {
    ...terms,
    name: data.name || data.code,
    intervals: data.intervals,
    planCodes: data.planCodes.length ? data.planCodes : null,
    countries: data.countries.length ? data.countries : null,
    startsOn: data.startsOn || null,
    endsOn: data.endsOn || null,
    maxRedemptions: data.maxRedemptions,
    perAccountLimit: data.perAccountLimit,
    minPurchaseMinor: data.minPurchaseMinor,
    minPurchaseCurrency: data.minPurchaseCurrency || null,
    isActive: data.active,
    updatedAt: now(),
  };
  if (existing) Object.assign(existing, values);
  else rows.unshift({ ...base, ...values, code: data.code });
  log("coupon.saved", data.code, data.reason);
  return { ok: true as const };
}

export async function linkProviderCoupon({
  data,
}: {
  data: { code: string; provider: string; mode: string; couponId: string; reason: string };
}) {
  requireManage();
  const row = rows.find((r) => r.code === data.code)!;
  row.mappings = [
    ...row.mappings.filter((m) => !(m.provider === data.provider && m.mode === data.mode)),
    { provider: data.provider, mode: data.mode, currency: "*", couponId: data.couponId },
  ];
  row.termsLocked = true;
  log("coupon.provider_linked", data.code, data.reason);
  return { ok: true as const };
}

export async function setPromotionStatus({
  data,
}: {
  data: { code: string; active: boolean; reason: string };
}) {
  requireManage();
  const row = rows.find((r) => r.code === data.code)!;
  if (data.active && row.endsOn && row.endsOn < day(0)) {
    throw new Error("This code has expired. Change its end date before turning it on.");
  }
  const wasSuspended = row.suspendedAt !== null;
  row.isActive = data.active;
  row.suspendedAt = data.active ? null : now();
  row.suspendedReason = data.active ? null : data.reason;
  log(
    data.active ? (wasSuspended ? "coupon.resumed" : "coupon.activated") : "coupon.suspended",
    data.code,
    data.reason,
  );
  return { code: data.code, active: data.active };
}

export async function setPromotionEligibility({
  data,
}: {
  data: { code: string; industries: string[]; companyIds: string[]; reason: string };
}) {
  requireManage();
  const row = rows.find((r) => r.code === data.code)!;
  row.industries = data.industries.length ? data.industries : null;
  row.companyIds = data.companyIds;
  log("coupon.eligibility_changed", data.code, data.reason);
  return { code: data.code };
}

export async function findBusinesses({ data }: { data: { query: string } }) {
  const q = data.query.trim().toLowerCase();
  return q.length < 2 ? [] : businesses.filter((b) => b.name.toLowerCase().includes(q));
}
