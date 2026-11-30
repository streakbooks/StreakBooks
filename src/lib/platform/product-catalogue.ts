import { z } from "zod";
import type { JsonValue } from "./catalog";
import type { LimitCell, PlanFeatureMatrix } from "./feature-admin";

/**
 * Product catalogue read model and the pure rules the console uses to explain it. The database
 * remains the authority: industry eligibility is validated by platform_set_industry_features and
 * effective access is decided only by winning_entitlements.
 */

export const industryStatuses = ["draft", "active", "retired"] as const;
export type IndustryStatus = (typeof industryStatuses)[number];
export const industryStatusLabels: Record<IndustryStatus, string> = {
  draft: "Draft",
  active: "Active",
  retired: "Inactive",
};
/** StatusBadge keys with the right tone for each industry status. */
export const industryStatusBadge: Record<IndustryStatus, string> = {
  draft: "draft",
  active: "active",
  retired: "inactive",
};

export type IndustryRule = { featureKey: string; eligible: boolean; updatedAt: string };
export type DependencyIssue = {
  featureKey: string;
  featureLabel: string;
  requiresKey: string;
  requiresLabel: string;
};
export type Industry = {
  code: string;
  name: string;
  description: string | null;
  status: IndustryStatus;
  sortOrder: number;
  defaultSettings: { [key: string]: JsonValue };
  version: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
  customers: number;
  activeSubscriptions: number;
  rules: IndustryRule[];
  dependencyIssues: DependencyIssue[];
};
export type CatalogueDependency = {
  featureKey: string;
  otherKey: string;
  kind: "requires" | "conflicts" | "optional";
};
export type CatalogueHistoryEntry = {
  id: number;
  action: string;
  entityId: string;
  reason: string;
  actor: string | null;
  before: JsonValue;
  after: JsonValue;
  at: string;
};
export type ProductCatalogue = {
  canManage: boolean;
  industries: Industry[];
  dependencies: CatalogueDependency[];
  history: CatalogueHistoryEntry[];
};

const code = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, "Use 2-40 lowercase letters, digits or _");
const reason = z.string().trim().min(3, "Enter a reason of at least 3 characters").max(1000);

export const industryInput = z
  .object({
    code,
    name: z.string().trim().min(1, "Enter a name").max(80),
    description: z.string().trim().max(500),
    status: z.enum(industryStatuses),
    sortOrder: z.number().int().min(0).max(10000),
    expectedVersion: z.number().int().positive().nullable(),
    reason,
  })
  .strict();
export type IndustryInput = z.infer<typeof industryInput>;

export const industryRulesInput = z
  .object({
    code,
    expectedVersion: z.number().int().positive(),
    changes: z
      .array(
        z
          .object({
            featureKey: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
            eligible: z.boolean().nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
    reason,
  })
  .strict();
export type IndustryRulesInput = z.infer<typeof industryRulesInput>;

/** Eligibility for one feature: a missing rule means eligible (the #142 contract). */
export function isEligible(rules: readonly IndustryRule[], featureKey: string): boolean {
  return !rules.some((rule) => rule.featureKey === featureKey && !rule.eligible);
}

/**
 * Mirrors private.industry_dependency_issues for a draft set of ineligible features, so the
 * editor can explain a refusal before it is sent. The server repeats the check.
 */
export function previewDependencyIssues(
  ineligible: ReadonlySet<string>,
  dependencies: readonly CatalogueDependency[],
  label: (key: string) => string,
): DependencyIssue[] {
  return dependencies
    .filter(
      (d) => d.kind === "requires" && !ineligible.has(d.featureKey) && ineligible.has(d.otherKey),
    )
    .map((d) => ({
      featureKey: d.featureKey,
      featureLabel: label(d.featureKey),
      requiresKey: d.otherKey,
      requiresLabel: label(d.otherKey),
    }));
}

/** The rule changes needed to move from the stored rules to a draft set of ineligible features. */
export function ruleChanges(
  rules: readonly IndustryRule[],
  ineligible: ReadonlySet<string>,
): { featureKey: string; eligible: boolean | null }[] {
  const stored = new Set(rules.filter((r) => !r.eligible).map((r) => r.featureKey));
  const changes: { featureKey: string; eligible: boolean | null }[] = [];
  for (const key of ineligible)
    if (!stored.has(key)) changes.push({ featureKey: key, eligible: false });
  for (const key of stored)
    if (!ineligible.has(key)) changes.push({ featureKey: key, eligible: null });
  return changes.sort((a, b) => a.featureKey.localeCompare(b.featureKey));
}

export type FeatureRelations = {
  requires: string[];
  requiredBy: string[];
  conflicts: string[];
  optional: string[];
};

/** Both directions of the dependency graph for one feature. */
export function featureRelations(
  key: string,
  dependencies: readonly CatalogueDependency[],
): FeatureRelations {
  const relations: FeatureRelations = { requires: [], requiredBy: [], conflicts: [], optional: [] };
  for (const d of dependencies) {
    if (d.featureKey === key) {
      if (d.kind === "requires") relations.requires.push(d.otherKey);
      else if (d.kind === "conflicts") relations.conflicts.push(d.otherKey);
      else relations.optional.push(d.otherKey);
    } else if (d.otherKey === key) {
      if (d.kind === "requires") relations.requiredBy.push(d.featureKey);
      else if (d.kind === "conflicts") relations.conflicts.push(d.featureKey);
    }
  }
  for (const list of Object.values(relations)) list.sort();
  return relations;
}

export type PlanInclusion = {
  planCode: string;
  planName: string;
  isPublic: boolean;
  versionNo: number | null;
  included: boolean;
  limit: number | null;
  explicit: boolean;
  draftChange: LimitCell | null;
};

/**
 * Whether each plan's live (latest published) version includes a feature, using the same rule as
 * the evaluator's plan candidate: a limits row, else the catalogue default.
 */
export function planInclusion(matrix: PlanFeatureMatrix, featureKey: string): PlanInclusion[] {
  const feature = matrix.features.find((f) => f.key === featureKey);
  const fallback = feature?.defaultEnabled ?? false;
  return matrix.plans
    .filter((plan) => plan.isActive)
    .map((plan) => {
      const published = plan.versions
        .filter((v) => v.status === "published")
        .sort((a, b) => b.versionNo - a.versionNo)[0];
      const draft = plan.versions
        .filter((v) => v.status === "draft" || v.status === "review")
        .sort((a, b) => b.versionNo - a.versionNo)[0];
      const cell = published?.limits[featureKey];
      const draftCell = draft?.limits[featureKey] ?? null;
      const included = cell ? cell.enabled : fallback;
      const limit = cell?.limit ?? null;
      const draftChange =
        draftCell && (draftCell.enabled !== included || draftCell.limit !== limit)
          ? draftCell
          : null;
      return {
        planCode: plan.code,
        planName: plan.name,
        isPublic: plan.isPublic,
        versionNo: published?.versionNo ?? null,
        included,
        limit,
        explicit: !!cell,
        draftChange,
      };
    });
}

export const availabilityLabels: Record<string, string> = {
  available: "Available",
  beta: "Beta",
  coming_soon: "Coming soon",
  deprecated: "Deprecated",
  internal: "Internal",
};

export type FeatureListSearch = {
  q?: string | undefined;
  module?: string | undefined;
  availability?: string | undefined;
};

export function parseFeatureListSearch(raw: Record<string, unknown>): FeatureListSearch {
  const text = (value: unknown, pattern: RegExp, max: number) =>
    typeof value === "string" && value.trim() && value.length <= max && pattern.test(value.trim())
      ? value.trim()
      : undefined;
  return {
    q: text(raw["q"], /^[\s\S]+$/, 120),
    module: text(raw["module"], /^[a-z][a-z0-9_]{0,63}$/, 64),
    availability: text(raw["availability"], /^[a-z_]{2,32}$/, 32),
  };
}

export function parseIndustryDetailSearch(raw: Record<string, unknown>): {
  tab?: "features" | "history" | undefined;
} {
  const tab = raw["tab"];
  return { tab: tab === "features" || tab === "history" ? tab : undefined };
}

/** A permanent industry code suggested from its name, e.g. "Health clinics" → health_clinics. */
export function suggestIndustryCode(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(slug) ? slug : slug ? `i_${slug}`.slice(0, 40) : "";
}

/** The same rule for any catalogue code (industries, plans). */
export const suggestCatalogueCode = suggestIndustryCode;
