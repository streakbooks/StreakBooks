import { z } from "zod";
import type { JsonValue } from "./catalog";
import { dependencyIssues, type DependencyIssue } from "./entitlements";
import {
  effectiveEnabled,
  groupDependencies,
  type CatalogueFeatureRow,
  type LimitCell,
  type PlanFeatureMatrix,
} from "./feature-admin";
import { isEligible, type Industry } from "./product-catalogue";

/**
 * Plans and pricing read model plus the pure rules the workspace uses to explain a plan. The
 * database stays the authority: plan versions are validated when edited and again when published,
 * and access is decided only by winning_entitlements.
 */

export type PlanPrice = {
  country: string | null;
  currency: string;
  interval: "month" | "year";
  amountMinor: number;
  strategy: string;
  needsReview: boolean;
};
export type PlanVersionSummary = {
  id: string;
  versionNo: number;
  status: "draft" | "review" | "published" | "archived";
  visibility: string;
  name: string;
  summary: string;
  reason: string | null;
  priceBook: boolean;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  publishedAt: string | null;
  subscribers: number;
  prices: PlanPrice[];
};
export type PriceInput = {
  interval: "month" | "year";
  country: string | null;
  currency: string;
  amountMinor: number;
  updatedAt: string;
};
export type CataloguePlan = {
  code: string;
  name: string;
  audience: string;
  summary: string;
  isPublic: boolean;
  isActive: boolean;
  sortOrder: number;
  rank: number;
  trialEnabled: boolean;
  trialDays: number;
  pricingSource: "legacy" | "price_book";
  updatedAt: string;
  subscribers: { [status: string]: number };
  versions: PlanVersionSummary[];
  priceInputs: PriceInput[];
};
export type PlanHistoryEntry = {
  id: number;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  actor: string | null;
  before: JsonValue;
  after: JsonValue;
  at: string;
  planCode: string | null;
};
export type PlanCatalogue = {
  canManage: boolean;
  isOwner: boolean;
  me: string | null;
  plans: CataloguePlan[];
  countries: { code: string; name: string; currency: string | null }[];
  history: PlanHistoryEntry[];
};

const code = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, "Use 2-40 lowercase letters, digits or _");
const reason = z.string().trim().min(3, "Enter a reason of at least 3 characters").max(1000);
const details = {
  code,
  name: z.string().trim().min(1, "Enter a name").max(80),
  summary: z.string().trim().max(500),
  audience: z.string().trim().max(120),
  rank: z.number().int().min(0).max(1000),
  sortOrder: z.number().int().min(0).max(10000),
  trialEnabled: z.boolean(),
  trialDays: z
    .number()
    .int()
    .min(1, "Trial must be 1-365 days")
    .max(365, "Trial must be 1-365 days"),
};
export const planCreateInput = z
  .object({
    ...details,
    monthlyUsdMinor: z.number().int().min(1, "Enter a monthly USD price").max(2147483647),
    yearlyUsdMinor: z.number().int().min(1).max(2147483647).nullable(),
    templatePlan: code.nullable(),
    reason,
  })
  .strict();
export const planEditInput = z
  .object({ ...details, isPublic: z.boolean(), isActive: z.boolean(), reason })
  .strict();
export type PlanCreateInput = z.infer<typeof planCreateInput>;
export type PlanEditInput = z.infer<typeof planEditInput>;

/** "12.50" → 1250. Money is entered in major units and stored as integer minor units. */
/**
 * A yearly price below one month's price is almost certainly a typing or autofill slip (QA found
 * $10 a month with $29 a year). Returns a message to show, or null when the pair is sensible.
 */
export function yearlyPriceProblem(
  monthlyMinor: number,
  yearlyMinor: number | null,
): string | null {
  if (yearlyMinor == null) return null;
  if (yearlyMinor < monthlyMinor)
    return "The yearly price is lower than one month's price. Check it, or leave it empty for monthly only.";
  if (yearlyMinor > monthlyMinor * 12)
    return "The yearly price is more than twelve monthly payments. Check it, or leave it empty.";
  return null;
}

/** "Equal to 2.9 months of the monthly price (76% off)": shown live under the yearly price. */
export function yearlyPriceHint(
  monthlyMinor: number | null,
  yearlyMinor: number | null,
): string | null {
  if (monthlyMinor == null || monthlyMinor < 1 || yearlyMinor == null || yearlyMinor < 1)
    return null;
  const months = Math.round((yearlyMinor / monthlyMinor) * 10) / 10;
  const off = Math.round((1 - yearlyMinor / (monthlyMinor * 12)) * 100);
  const saving = off > 0 ? `${off}% off` : off < 0 ? `${-off}% more than monthly` : "no discount";
  return `Equal to ${months.toLocaleString("en-GB")} months of the monthly price (${saving}).`;
}

export function parseMajorToMinor(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null;
  const [whole = "0", fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function liveVersion(plan: CataloguePlan): PlanVersionSummary | null {
  return plan.versions.find((v) => v.status === "published") ?? null;
}

export function openDraft(plan: CataloguePlan): PlanVersionSummary | null {
  return plan.versions.find((v) => v.status === "draft" || v.status === "review") ?? null;
}

export type PlanSaleStatus = "on_sale" | "hidden" | "draft" | "not_on_sale" | "legacy";
export const saleStatusLabels: Record<PlanSaleStatus, string> = {
  on_sale: "On sale",
  hidden: "Private",
  draft: "Not yet published",
  not_on_sale: "Not on sale",
  legacy: "Legacy",
};
/** StatusBadge keys giving each sale status the right tone. */
export const saleStatusBadge: Record<PlanSaleStatus, string> = {
  on_sale: "active",
  hidden: "scheduled",
  draft: "draft",
  not_on_sale: "inactive",
  legacy: "archived",
};

/** Whether new customers can buy a plan, mirroring billing_checkout_price and the public price list. */
export function saleStatus(plan: CataloguePlan): PlanSaleStatus {
  if (plan.pricingSource === "legacy") return "legacy";
  if (!plan.isActive) return "not_on_sale";
  if (!liveVersion(plan)) return "draft";
  return plan.isPublic ? "on_sale" : "hidden";
}

/**
 * The base (no country) price for an interval, or null. USD is preferred: current plans keep their
 * base price in USD, while some legacy plans only have GBP or NZD base rows (QA B3), which are shown
 * in their own currency rather than under a USD heading.
 */
export function basePrice(
  version: PlanVersionSummary | null,
  interval: "month" | "year",
): PlanPrice | null {
  const base = version?.prices.filter((p) => p.country === null && p.interval === interval) ?? [];
  return base.find((p) => p.currency === "USD") ?? base[0] ?? null;
}

export function totalSubscribers(plan: CataloguePlan): number {
  return Object.values(plan.subscribers).reduce((sum, n) => sum + n, 0);
}

export type PlanFilter = "all" | PlanSaleStatus;
export type PlanListSearch = {
  q?: string | undefined;
  status?: PlanSaleStatus | undefined;
  view?: "compare" | undefined;
};
export function parsePlanListSearch(raw: Record<string, unknown>): PlanListSearch {
  const q =
    typeof raw["q"] === "string" && raw["q"].trim() && raw["q"].length <= 80
      ? raw["q"].trim()
      : undefined;
  const status = z
    .enum(["on_sale", "hidden", "draft", "not_on_sale", "legacy"])
    .safeParse(raw["status"]);
  return {
    q,
    status: status.success ? status.data : undefined,
    view: raw["view"] === "compare" ? "compare" : undefined,
  };
}

export const planTabs = ["overview", "pricing", "features", "industries", "versions"] as const;
export type PlanTab = (typeof planTabs)[number];
export function parsePlanDetailSearch(raw: Record<string, unknown>): {
  tab?: Exclude<PlanTab, "overview"> | undefined;
} {
  const parsed = z.enum(["pricing", "features", "industries", "versions"]).safeParse(raw["tab"]);
  return { tab: parsed.success ? parsed.data : undefined };
}

/** Features a version grants: its limits rows, else the catalogue default (as the evaluator does). */
export function includedFeatures(
  limits: Record<string, LimitCell>,
  features: readonly CatalogueFeatureRow[],
): Set<string> {
  return effectiveEnabled(limits, features);
}

/** Every dependency problem in a version; the server refuses to publish while any remain. */
export function versionIssues(
  limits: Record<string, LimitCell>,
  matrix: Pick<PlanFeatureMatrix, "features" | "dependencies">,
): DependencyIssue[] {
  return dependencyIssues(
    [...effectiveEnabled(limits, matrix.features)],
    groupDependencies(matrix.dependencies),
  );
}

export type FeatureDelta = {
  added: string[];
  removed: string[];
  limitChanges: { key: string; from: number | null; to: number | null }[];
};

/** What changes for new subscribers between two versions' limits. */
export function featureDelta(
  from: Record<string, LimitCell>,
  to: Record<string, LimitCell>,
  features: readonly CatalogueFeatureRow[],
): FeatureDelta {
  const before = effectiveEnabled(from, features);
  const after = effectiveEnabled(to, features);
  const delta: FeatureDelta = { added: [], removed: [], limitChanges: [] };
  for (const feature of features) {
    const key = feature.key;
    if (after.has(key) && !before.has(key)) delta.added.push(key);
    else if (before.has(key) && !after.has(key)) delta.removed.push(key);
    else if (after.has(key)) {
      const a = from[key]?.limit ?? null;
      const b = to[key]?.limit ?? null;
      if (a !== b) delta.limitChanges.push({ key, from: a, to: b });
    }
  }
  return delta;
}

export type IndustryFit = {
  industry: Industry;
  available: string[];
  excluded: string[];
  unavailableModules: string[];
};

/**
 * What a plan delivers to businesses in each industry: plan features minus the industry's
 * exclusions. A module is unavailable when every feature the plan includes in it is excluded.
 */
export function industryFit(
  included: ReadonlySet<string>,
  industries: readonly Industry[],
  features: readonly CatalogueFeatureRow[],
): IndustryFit[] {
  const moduleOf = new Map(features.map((f) => [f.key, f.module]));
  return industries.map((industry) => {
    const available: string[] = [];
    const excluded: string[] = [];
    for (const key of [...included].sort()) {
      (isEligible(industry.rules, key) ? available : excluded).push(key);
    }
    const modules = new Map<string, { total: number; excluded: number }>();
    for (const key of included) {
      const module = moduleOf.get(key) ?? "other";
      const entry = modules.get(module) ?? { total: 0, excluded: 0 };
      entry.total += 1;
      if (!isEligible(industry.rules, key)) entry.excluded += 1;
      modules.set(module, entry);
    }
    const unavailableModules = [...modules.entries()]
      .filter(([, e]) => e.total > 0 && e.total === e.excluded)
      .map(([m]) => m)
      .sort();
    return { industry, available, excluded, unavailableModules };
  });
}
