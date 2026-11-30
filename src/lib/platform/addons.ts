import { z } from "zod";
import type { JsonValue } from "./catalog";

/**
 * Add-ons read model and the pure rules the workspace uses. The database is the authority: an
 * add-on grants access only through an active assignment that public.winning_entitlements reads,
 * and every assignment is re-checked there (status, quantity, plan, industry, dependencies).
 */

export const addonStatuses = ["draft", "active", "retired"] as const;
export type AddonStatus = (typeof addonStatuses)[number];
export const addonStatusLabels: Record<AddonStatus, string> = {
  draft: "Draft",
  active: "On sale",
  retired: "Retired",
};
export const addonStatusBadge: Record<AddonStatus, string> = {
  draft: "draft",
  active: "active",
  retired: "archived",
};

export type AssignmentStatus = "active" | "scheduled" | "expired" | "cancelled";
export const assignmentStatusLabels: Record<AssignmentStatus, string> = {
  active: "Active",
  scheduled: "Starts later",
  expired: "Expired",
  cancelled: "Cancelled",
};
export const assignmentStatusBadge: Record<AssignmentStatus, string> = {
  active: "active",
  scheduled: "scheduled",
  expired: "expired",
  cancelled: "cancelled",
};

export type AddonFeature = { featureKey: string; limitIncrement: number | null };
export type AddonAssignmentRow = {
  id: string;
  companyId: string;
  companyName: string;
  quantity: number;
  status: AssignmentStatus;
  startsAt: string;
  endsAt: string | null;
};
export type Addon = {
  code: string;
  name: string;
  description: string | null;
  status: AddonStatus;
  currency: string;
  monthlyAmountMinor: number;
  yearlyAmountMinor: number | null;
  unitLabel: string;
  maxQuantity: number;
  selfServe: boolean;
  needsReview: boolean;
  compatiblePlans: string[];
  eligibleIndustries: string[];
  version: number;
  updatedAt: string;
  features: AddonFeature[];
  activeAssignments: number;
  assignments: AddonAssignmentRow[];
};
export type AddonHistoryEntry = {
  id: number;
  action: string;
  entityId: string;
  reason: string;
  actor: string | null;
  before: JsonValue;
  after: JsonValue;
  at: string;
};
export type AddonCatalogue = {
  canManage: boolean;
  features: { key: string; label: string; metering: string; category: string }[];
  plans: { code: string; name: string; isActive: boolean }[];
  industries: { code: string; name: string; status: string }[];
  currencies: string[];
  addons: Addon[];
  history: AddonHistoryEntry[];
};

export type CompanyAddon = {
  id: string;
  addonCode: string;
  name: string;
  quantity: number;
  unitLabel: string;
  status: AssignmentStatus;
  startsAt: string;
  endsAt: string | null;
  source: "platform" | "offer" | "provider";
  reason: string | null;
  cancelledAt: string | null;
  createdAt: string;
  currency: string;
  monthlyAmountMinor: number;
  features: AddonFeature[];
};
export type AvailableAddon = {
  code: string;
  name: string;
  maxQuantity: number;
  unitLabel: string;
  currency: string;
  monthlyAmountMinor: number;
  compatiblePlans: string[];
  eligibleIndustries: string[];
};
export type CompanyAddons = {
  business: { planCode: string | null; industryCode: string | null } | null;
  assignments: CompanyAddon[];
  available: AvailableAddon[];
  canManage: boolean;
};

const code = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, "Use 2-40 lowercase letters, digits or _");
const reason = z.string().trim().min(3, "Enter a reason of at least 3 characters").max(1000);
const instant = z.string().datetime({ offset: true });

export const addonInput = z
  .object({
    code,
    name: z.string().trim().min(1, "Enter a name").max(80),
    description: z.string().trim().max(500),
    status: z.enum(addonStatuses),
    currency: z.string().regex(/^[A-Z]{3}$/, "Choose a currency"),
    monthlyAmountMinor: z.number().int().min(0, "Enter a monthly price").max(2147483647),
    yearlyAmountMinor: z.number().int().min(0).max(2147483647).nullable(),
    unitLabel: z.string().trim().min(1, "Enter a unit label").max(30),
    maxQuantity: z.number().int().min(1, "Maximum quantity must be 1-10000").max(10000),
    compatiblePlans: z.array(code).max(100),
    eligibleIndustries: z.array(code).max(100),
    features: z
      .array(
        z
          .object({
            featureKey: z.string().min(1).max(80),
            limitIncrement: z.number().int().positive().max(1_000_000_000).nullable(),
          })
          .strict(),
      )
      .max(50),
    expectedVersion: z.number().int().positive().nullable(),
    reason,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status === "active" && value.features.length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "An add-on on sale must unlock at least one feature",
      });
    }
    const keys = value.features.map((f) => f.featureKey);
    if (new Set(keys).size !== keys.length) {
      ctx.addIssue({ code: "custom", message: "Each feature can appear once" });
    }
  });
export type AddonInput = z.infer<typeof addonInput>;

export const assignAddonInput = z
  .object({
    companyId: z.string().uuid(),
    addonCode: code,
    quantity: z.number().int().min(1).max(10000),
    startsAt: instant.nullable(),
    endsAt: instant.nullable(),
    reason,
  })
  .strict();
export const updateAssignmentInput = z
  .object({
    id: z.string().uuid(),
    quantity: z.number().int().min(1).max(10000),
    endsAt: instant.nullable(),
    reason,
  })
  .strict();
export const cancelAssignmentInput = z.object({ id: z.string().uuid(), reason }).strict();
export const companyAddonsInput = z.object({ companyId: z.string().uuid() }).strict();

export type AddonListSearch = { q?: string | undefined; status?: AddonStatus | undefined };
export function parseAddonListSearch(raw: Record<string, unknown>): AddonListSearch {
  const rawQ = raw["q"];
  const q = typeof rawQ === "string" && rawQ.trim() ? rawQ.trim().slice(0, 80) : undefined;
  const status = addonStatuses.find((s) => s === raw["status"]);
  return { ...(q ? { q } : {}), ...(status ? { status } : {}) };
}

export const addonDetailTabs = ["overview", "customers", "history"] as const;
export type AddonDetailTab = (typeof addonDetailTabs)[number];
export function parseAddonDetailSearch(raw: Record<string, unknown>): {
  tab?: Exclude<AddonDetailTab, "overview"> | undefined;
} {
  const tab = addonDetailTabs.find(
    (t): t is Exclude<AddonDetailTab, "overview"> => t === raw["tab"] && t !== "overview",
  );
  return tab ? { tab } : {};
}

/** Why an add-on cannot be assigned to a business, checked again by the database. */
export function assignmentBlocker(
  addon: Pick<AvailableAddon, "compatiblePlans" | "eligibleIndustries" | "name">,
  business: { planCode: string | null; industryCode: string | null },
  held: readonly Pick<CompanyAddon, "addonCode" | "status">[],
  addonCode: string,
): string | null {
  if (
    held.some(
      (h) => h.addonCode === addonCode && (h.status === "active" || h.status === "scheduled"),
    )
  ) {
    return "The business already has this add-on. Change its quantity or end date instead.";
  }
  if (
    addon.compatiblePlans.length > 0 &&
    (!business.planCode || !addon.compatiblePlans.includes(business.planCode))
  ) {
    return `${addon.name} is not available on the business's plan.`;
  }
  if (
    addon.eligibleIndustries.length > 0 &&
    (!business.industryCode || !addon.eligibleIndustries.includes(business.industryCode))
  ) {
    return `${addon.name} is not available for the business's industry.`;
  }
  return null;
}

/** Plain-language effect of an add-on, e.g. "Unlocks Projects · +5 invoices per pack". */
export function describeAddonEffect(
  features: readonly AddonFeature[],
  labels: ReadonlyMap<string, string>,
  unitLabel: string,
): string[] {
  return features.map((f) => {
    const label = labels.get(f.featureKey) ?? f.featureKey;
    return f.limitIncrement == null
      ? `Unlocks ${label}`
      : `${label}: +${f.limitIncrement.toLocaleString("en-GB")} per ${unitLabel}`;
  });
}

/** Total limit increment a quantity adds for each metered feature. */
export function limitIncrements(
  features: readonly AddonFeature[],
  quantity: number,
): { featureKey: string; increment: number }[] {
  return features
    .filter((f): f is AddonFeature & { limitIncrement: number } => f.limitIncrement != null)
    .map((f) => ({ featureKey: f.featureKey, increment: f.limitIncrement * quantity }));
}

export const addonActionLabels: Record<string, string> = {
  "addon.created": "Add-on created",
  "addon.updated": "Add-on changed",
  "addon.assigned": "Assigned to a business",
  "addon.assignment_updated": "Assignment changed",
  "addon.cancelled": "Assignment cancelled",
};

/** "2026-12-31" (a date input) → end of that day in UTC, or null for empty. */
export function endOfDayIso(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day.trim())) return null;
  const parsed = new Date(`${day.trim()}T23:59:59.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}
