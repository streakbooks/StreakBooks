import { z } from "zod";
import { formatMoney } from "./subscription-format";

/**
 * Promotions read model and pure presentation rules. Codes are evaluated only by the database
 * (billing.coupon_evaluation, used by checkout quote and attach); redemption happens only on a
 * verified provider payment. Nothing here decides whether a customer gets a discount.
 */

export const promotionStatuses = [
  "active",
  "scheduled",
  "suspended",
  "inactive",
  "expired",
  "exhausted",
  "legacy",
] as const;
export type PromotionStatus = (typeof promotionStatuses)[number];
export const promotionStatusLabels: Record<PromotionStatus, string> = {
  active: "Active",
  scheduled: "Starts later",
  suspended: "Suspended",
  inactive: "Not turned on",
  expired: "Expired",
  exhausted: "Fully redeemed",
  legacy: "Earlier plans only",
};
export const promotionStatusBadge: Record<PromotionStatus, string> = {
  active: "active",
  scheduled: "scheduled",
  suspended: "pending",
  inactive: "draft",
  expired: "expired",
  exhausted: "completed",
  legacy: "archived",
};

export type Promotion = {
  code: string;
  name: string;
  kind: "percent" | "amount" | "extra_trial_days" | "extra_free_months";
  percentBps: number;
  amountMinor: number;
  amountCurrency: string | null;
  durationType: "once" | "repeating" | "forever";
  durationMonths: number | null;
  intervals: "any" | "month" | "year";
  planCodes: string[] | null;
  countries: string[] | null;
  industries: string[] | null;
  companies: { id: string; name: string }[];
  startsOn: string | null;
  endsOn: string | null;
  maxRedemptions: number | null;
  redemptionCount: number;
  perAccountLimit: number | null;
  minPurchaseMinor: number | null;
  minPurchaseCurrency: string | null;
  isActive: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  updatedAt: string;
  reserved: number;
  termsLocked: boolean;
  mappings: { provider: string; mode: string; currency: string; couponId: string }[];
  status: PromotionStatus;
};
export type PromotionRedemption = {
  id: string;
  offerCode: string;
  companyId: string;
  companyName: string | null;
  status: "reserved" | "redeemed" | "released" | "lapsed";
  discountMinor: number | null;
  currency: string | null;
  createdAt: string;
  redeemedAt: string | null;
};
export type PromotionHistoryEntry = {
  id: number;
  action: string;
  code: string;
  reason: string;
  actor: string | null;
  at: string;
};
export type PromotionsData = {
  canManage: boolean;
  today: string;
  plans: { code: string; name: string; isActive: boolean }[];
  industries: { code: string; name: string; status: string }[];
  currencies: string[];
  countries: { code: string; name: string }[];
  promotions: Promotion[];
  redemptions: PromotionRedemption[];
  history: PromotionHistoryEntry[];
};
export type BusinessMatch = {
  id: string;
  name: string;
  countryCode: string;
  industryCode: string | null;
  isDemo: boolean;
};

const code = z.string().regex(/^[A-Z0-9_-]{3,40}$/, "Unknown promo code");
const reason = z.string().trim().min(3, "Enter a reason of at least 3 characters").max(1000);

export const promotionStatusInput = z.object({ code, active: z.boolean(), reason }).strict();
export const promotionEligibilityInput = z
  .object({
    code,
    industries: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/)).max(100),
    companyIds: z.array(z.string().uuid()).max(500),
    reason,
  })
  .strict();
export const findBusinessesInput = z.object({ query: z.string().trim().max(80) }).strict();

/** "10% off the first payment", "£5.00 off each payment for 3 months". */
export function describeDiscount(
  p: Pick<
    Promotion,
    "kind" | "percentBps" | "amountMinor" | "amountCurrency" | "durationType" | "durationMonths"
  >,
): string {
  const value =
    p.kind === "percent"
      ? `${trimPercent(p.percentBps)} off`
      : p.kind === "amount"
        ? `${formatMoney(p.amountMinor, p.amountCurrency)} off`
        : p.kind === "extra_trial_days"
          ? "Extra trial days"
          : "Extra free months";
  if (p.kind !== "percent" && p.kind !== "amount") return `${value} (earlier plans only)`;
  const duration =
    p.durationType === "repeating"
      ? `each payment for ${p.durationMonths ?? "?"} month${p.durationMonths === 1 ? "" : "s"}`
      : p.durationType === "forever"
        ? "every payment"
        : "the first payment";
  return `${value} ${duration}`;
}

/** 1000 → "10%", 1250 → "12.5%". Basis points are integers; no floating point arithmetic on money. */
export function trimPercent(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const fraction = String(bps % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}%` : `${whole}%`;
}

/** Who can use the code, in plain words. Empty lists mean no restriction. */
export function eligibilitySummary(
  p: Pick<Promotion, "planCodes" | "countries" | "industries" | "companies" | "intervals">,
  names: { plans: ReadonlyMap<string, string>; industries: ReadonlyMap<string, string> },
): string[] {
  const lines: string[] = [];
  if (p.companies.length > 0) {
    lines.push(
      p.companies.length === 1
        ? `Only ${p.companies[0]!.name}`
        : `Only ${p.companies.length} named businesses`,
    );
  }
  if (p.industries?.length) {
    lines.push(`Industries: ${p.industries.map((c) => names.industries.get(c) ?? c).join(", ")}`);
  }
  if (p.planCodes?.length) {
    lines.push(`Plans: ${p.planCodes.map((c) => names.plans.get(c) ?? c).join(", ")}`);
  }
  if (p.countries?.length) {
    lines.push(
      p.countries.length <= 4
        ? `Countries: ${p.countries.join(", ")}`
        : `${p.countries.length} countries`,
    );
  }
  if (p.intervals !== "any")
    lines.push(p.intervals === "year" ? "Yearly billing" : "Monthly billing");
  return lines.length ? lines : ["Any business"];
}

/** Which status actions are offered; the database re-checks every one. */
export function statusAction(
  p: Pick<Promotion, "status" | "isActive" | "endsOn" | "kind">,
  today: string,
): { kind: "suspend" | "resume"; disabledReason: string | null } | null {
  if (p.kind !== "percent" && p.kind !== "amount") return null;
  if (p.isActive) return { kind: "suspend", disabledReason: null };
  if (p.endsOn && p.endsOn < today) {
    return { kind: "resume", disabledReason: "Expired. Change the end date first." };
  }
  return { kind: "resume", disabledReason: null };
}

/** Button wording: a suspended code is resumed; a code that was never on is turned on. */
export function statusActionLabel(
  action: { kind: "suspend" | "resume" },
  p: Pick<Promotion, "status">,
): "Suspend" | "Resume" | "Turn on" {
  if (action.kind === "suspend") return "Suspend";
  return p.status === "suspended" ? "Resume" : "Turn on";
}

export type PromotionListSearch = {
  q?: string | undefined;
  status?: PromotionStatus | undefined;
};
export function parsePromotionListSearch(raw: Record<string, unknown>): PromotionListSearch {
  const rawQ = raw["q"];
  const q = typeof rawQ === "string" && rawQ.trim() ? rawQ.trim().slice(0, 80) : undefined;
  const status = promotionStatuses.find((s) => s === raw["status"]);
  return { ...(q ? { q } : {}), ...(status ? { status } : {}) };
}

export const promotionTabs = ["overview", "eligibility", "redemptions", "history"] as const;
export type PromotionTab = (typeof promotionTabs)[number];
export function parsePromotionDetailSearch(raw: Record<string, unknown>): {
  tab?: Exclude<PromotionTab, "overview"> | undefined;
} {
  const tab = promotionTabs.find(
    (t): t is Exclude<PromotionTab, "overview"> => t === raw["tab"] && t !== "overview",
  );
  return tab ? { tab } : {};
}

export const promotionActionLabels: Record<string, string> = {
  "coupon.saved": "Code saved",
  "coupon.suspended": "Suspended",
  "coupon.activated": "Turned on",
  "coupon.resumed": "Resumed",
  "coupon.eligibility_changed": "Eligibility changed",
  "coupon.provider_linked": "Provider offer linked",
};
export const redemptionStatusLabels: Record<PromotionRedemption["status"], string> = {
  reserved: "In checkout",
  redeemed: "Redeemed",
  released: "Released",
  lapsed: "Checkout abandoned",
};
export const redemptionStatusBadge: Record<PromotionRedemption["status"], string> = {
  reserved: "pending",
  redeemed: "active",
  released: "cancelled",
  lapsed: "expired",
};
