/**
 * Platform feature administration: plan-feature editing and feature rollouts.
 *
 * The database (20261130100000_billing_platform_feature_admin.sql) is authoritative for
 * permissions, immutability, dependencies and audit. These schemas reject malformed input before
 * it reaches the RPC and give the browser the same rules for early feedback.
 */
import { z } from "zod";
import { dependencyIssues, type DependencyIssue, type FeatureDependency } from "./entitlements";
import type { JsonValue } from "./catalog";

const featureKey = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_]+$/, "Use a stable feature key.");
const planCode = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_]+$/, "Choose a plan.");
const reason = z.string().trim().min(3, "Record a reason (at least 3 characters).").max(1000);
const isoDate = z.string().datetime({ offset: true });

export const planFeatureChangeSchema = z.object({
  featureKey,
  enabled: z.boolean(),
  limit: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable(),
});
export type PlanFeatureChange = z.infer<typeof planFeatureChangeSchema>;

const changeList = z
  .array(planFeatureChangeSchema)
  .min(1, "Change at least one feature.")
  .max(100, "Change at most 100 features at once.")
  .refine((rows) => new Set(rows.map((row) => row.featureKey)).size === rows.length, {
    message: "Each feature can appear only once.",
  });

/** Fork a new draft from the plan's published version (platform_draft_plan_limits). */
export const draftPlanFeaturesSchema = z.object({ planCode, changes: changeList, reason });
/** Edit a draft or review version in place (platform_update_plan_version_limits). */
export const updatePlanVersionFeaturesSchema = z.object({
  versionId: z.string().uuid(),
  changes: changeList,
  reason,
});
export const planFeatureMatrixSchema = z.object({ planCode: planCode.nullable().default(null) });

export const ROLLOUT_MODES = [
  "immediate",
  "scheduled",
  "percentage",
  "allowlist",
  "internal",
  "trial",
  "region",
] as const;
export type AdminRolloutMode = (typeof ROLLOUT_MODES)[number];

export const ROLLOUT_MODE_LABELS: Record<AdminRolloutMode, string> = {
  immediate: "Everyone now",
  scheduled: "Scheduled window",
  percentage: "Percentage of organisations",
  allowlist: "Named organisations",
  internal: "Internal organisations",
  trial: "Organisations on a trial",
  region: "One region",
};

export type RolloutDraft = {
  featureKey: string;
  mode: AdminRolloutMode;
  percent: number | null;
  allowlist: string[];
  targetRegion: string | null;
  startsAt: string | null;
  endsAt: string | null;
  expectedCurrent: string | null;
  reason: string;
};

/** The same rules as platform_set_feature_rollout, in the same order. */
export function rolloutIssues(draft: RolloutDraft, now: Date = new Date()): string[] {
  const issues: string[] = [];
  if (draft.reason.trim().length < 3) issues.push("Record a reason (at least 3 characters).");
  if (draft.mode === "percentage") {
    if (
      draft.percent === null ||
      !Number.isInteger(draft.percent) ||
      draft.percent < 0 ||
      draft.percent > 100
    ) {
      issues.push("Percentage must be a whole number between 0 and 100.");
    }
  }
  if (draft.mode === "scheduled" && !draft.startsAt) {
    issues.push("A scheduled rollout needs a start time.");
  }
  const starts = draft.startsAt ? Date.parse(draft.startsAt) : null;
  const ends = draft.endsAt ? Date.parse(draft.endsAt) : null;
  if (starts !== null && Number.isNaN(starts)) issues.push("Enter a valid start time.");
  if (ends !== null && Number.isNaN(ends)) issues.push("Enter a valid end time.");
  if (starts !== null && ends !== null && !Number.isNaN(starts) && ends <= starts) {
    issues.push("Rollout end must be after its start.");
  }
  if (ends !== null && !Number.isNaN(ends) && ends <= now.getTime()) {
    issues.push("Rollout end must be in the future.");
  }
  if (draft.mode === "region" && !/^[A-Za-z]{2}$/.test((draft.targetRegion ?? "").trim())) {
    issues.push("A two-letter target region is required.");
  }
  if (draft.mode === "allowlist" || draft.mode === "internal") {
    const unique = new Set(draft.allowlist);
    if (unique.size === 0) issues.push("Add at least one organisation to the allowlist.");
    if (unique.size > 500) issues.push("An allowlist can hold at most 500 organisations.");
  }
  return issues;
}

export const setFeatureRolloutSchema = z
  .object({
    featureKey,
    mode: z.enum(ROLLOUT_MODES),
    percent: z.number().int().min(0).max(100).nullable(),
    allowlist: z.array(z.string().uuid()).max(500),
    targetRegion: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2}$/)
      .nullable(),
    startsAt: isoDate.nullable(),
    endsAt: isoDate.nullable(),
    expectedCurrent: z.string().uuid().nullable(),
    reason,
  })
  .superRefine((value, ctx) => {
    for (const message of rolloutIssues(value)) ctx.addIssue({ code: "custom", message });
  });
export const listFeatureRolloutsSchema = z.object({
  featureKey: featureKey.nullable().default(null),
});

/** Splits pasted organisation ids on commas, spaces or new lines. */
export function parseAllowlist(text: string): { ids: string[]; invalid: string[] } {
  const tokens = text
    .split(/[\s,;]+/)
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const ids = [...new Set(tokens.filter((token) => uuid.test(token)))];
  const invalid = tokens.filter((token) => !uuid.test(token));
  return { ids, invalid };
}

// ----------------------------------------------------------------------------- RPC results

const limitCell = z.object({ enabled: z.boolean(), limit: z.number().nullable() });
export type LimitCell = z.infer<typeof limitCell>;

const versionRow = z.object({
  id: z.string(),
  versionNo: z.number(),
  status: z.enum(["draft", "review", "published", "archived"]),
  visibility: z.string(),
  reason: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  publishedAt: z.string().nullable(),
  priceBook: z.boolean(),
  editable: z.boolean(),
  limits: z.record(z.string(), limitCell),
});
export type PlanVersionRow = z.infer<typeof versionRow>;

// Audit before/after states are free-form JSON. Typed as JsonValue (not unknown) so server
// function results stay serializable. z.custom (already in the client bootstrap) is used rather
// than a recursive z.lazy schema, which would add a new Zod class to the shared bootstrap chunk.
export function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > 32) return false;
  if (value === null) return true;
  if (typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1));
  if (typeof value === "object") {
    return Object.values(value).every((item) => isJsonValue(item, depth + 1));
  }
  return false;
}
const jsonValue = z.custom<JsonValue>((value) => isJsonValue(value), "Expected JSON");

const auditEntry = z.object({
  id: z.union([z.number(), z.string()]),
  action: z.string(),
  actor: z.string().nullable(),
  reason: z.string(),
  at: z.string(),
  before: jsonValue,
  after: jsonValue,
});

export const planFeatureMatrixResult = z.object({
  canEdit: z.boolean(),
  plans: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      rank: z.number(),
      isPublic: z.boolean(),
      isActive: z.boolean(),
      versions: z.array(versionRow),
    }),
  ),
  features: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      description: z.string(),
      category: z.string(),
      module: z.string(),
      metering: z.string(),
      availability: z.string(),
      defaultEnabled: z.boolean(),
    }),
  ),
  dependencies: z.array(
    z.object({
      featureKey: z.string(),
      otherKey: z.string(),
      kind: z.enum(["requires", "conflicts", "optional"]),
    }),
  ),
  history: z.array(auditEntry.extend({ versionId: z.string() })),
});
export type PlanFeatureMatrix = z.infer<typeof planFeatureMatrixResult>;
export type CatalogueFeatureRow = PlanFeatureMatrix["features"][number];

const rolloutRow = z.object({
  id: z.string(),
  feature_key: z.string(),
  mode: z.string(),
  percent: z.number(),
  allowlist: z.array(z.string()),
  target_region: z.string().nullable(),
  starts_at: z.string().nullable(),
  ends_at: z.string().nullable(),
  reason: z.string(),
  created_by: z.string().nullable(),
  created_at: z.string(),
});
export type RolloutRow = z.infer<typeof rolloutRow>;

export const featureRolloutsResult = z.object({
  canManage: z.boolean(),
  features: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      module: z.string(),
      availability: z.string(),
      current: rolloutRow.nullable(),
      killSwitch: z.boolean(),
    }),
  ),
  history: z.array(rolloutRow),
  audit: z.array(auditEntry),
});
export type FeatureRollouts = z.infer<typeof featureRolloutsResult>;

// ----------------------------------------------------------------------------- plan helpers

/** Whether a feature is effectively on for a version: its limits row, else the catalogue default. */
export function effectiveEnabled(
  limits: Record<string, LimitCell>,
  features: readonly CatalogueFeatureRow[],
): Set<string> {
  const on = new Set<string>();
  for (const feature of features) {
    const cell = limits[feature.key];
    if (cell ? cell.enabled : feature.defaultEnabled) on.add(feature.key);
  }
  return on;
}

export function groupDependencies(rows: PlanFeatureMatrix["dependencies"]): FeatureDependency[] {
  const byFeature = new Map<
    string,
    { requires: string[]; conflicts: string[]; optional: string[] }
  >();
  for (const row of rows) {
    const entry = byFeature.get(row.featureKey) ?? { requires: [], conflicts: [], optional: [] };
    if (row.kind === "requires") entry.requires.push(row.otherKey);
    else if (row.kind === "conflicts") entry.conflicts.push(row.otherKey);
    else entry.optional.push(row.otherKey);
    byFeature.set(row.featureKey, entry);
  }
  return [...byFeature.entries()].map(([key, entry]) => ({ featureKey: key, ...entry }));
}

/**
 * Dependency issues after applying pending changes, limited to dependencies that touch a
 * changed feature (the same scope platform_update_plan_version_limits enforces).
 */
export function pendingDependencyIssues(input: {
  limits: Record<string, LimitCell>;
  changes: readonly PlanFeatureChange[];
  features: readonly CatalogueFeatureRow[];
  dependencies: PlanFeatureMatrix["dependencies"];
}): DependencyIssue[] {
  const next: Record<string, LimitCell> = { ...input.limits };
  for (const change of input.changes) {
    next[change.featureKey] = { enabled: change.enabled, limit: change.limit };
  }
  const touched = new Set(input.changes.map((change) => change.featureKey));
  return dependencyIssues(
    [...effectiveEnabled(next, input.features)],
    groupDependencies(input.dependencies),
  ).filter((issue) => touched.has(issue.featureKey) || touched.has(issue.otherKey));
}

/** Changes that differ from the stored version, ready for the RPC. */
export function changedFeatures(
  limits: Record<string, LimitCell>,
  edits: Record<string, LimitCell>,
  features: readonly CatalogueFeatureRow[],
): PlanFeatureChange[] {
  const changes: PlanFeatureChange[] = [];
  for (const feature of features) {
    const edit = edits[feature.key];
    if (!edit) continue;
    const stored = limits[feature.key];
    const storedEnabled = stored ? stored.enabled : feature.defaultEnabled;
    const storedLimit = stored ? stored.limit : null;
    if (edit.enabled !== storedEnabled || edit.limit !== storedLimit) {
      changes.push({ featureKey: feature.key, enabled: edit.enabled, limit: edit.limit });
    }
  }
  return changes;
}

export type FeatureDiff = {
  featureKey: string;
  before: LimitCell | null;
  after: LimitCell | null;
};

function asCell(value: unknown): LimitCell | null {
  const parsed = limitCell.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Per-feature before/after from an audit entry's `features` maps; unparseable entries are skipped. */
export function auditFeatureDiff(before: unknown, after: unknown): FeatureDiff[] {
  const read = (state: unknown): Map<string, unknown> => {
    if (typeof state !== "object" || state === null || !("features" in state)) return new Map();
    const features = state.features;
    if (typeof features !== "object" || features === null) return new Map();
    return new Map(Object.entries(features));
  };
  const b = read(before);
  const a = read(after);
  const keys = [...new Set([...b.keys(), ...a.keys()])].sort();
  return keys
    .map((key) => ({ featureKey: key, before: asCell(b.get(key)), after: asCell(a.get(key)) }))
    .filter(
      (diff) =>
        diff.before?.enabled !== diff.after?.enabled || diff.before?.limit !== diff.after?.limit,
    );
}

export function describeCell(cell: LimitCell | null, metered: boolean): string {
  if (!cell) return "Catalogue default";
  if (!cell.enabled) return "Off";
  if (!metered) return "On";
  return cell.limit === null
    ? "On · unlimited"
    : `On · limit ${cell.limit.toLocaleString("en-GB")}`;
}

export function describeRollout(row: RolloutRow | null): string {
  if (!row) return "No rollout — plan and catalogue rules apply";
  switch (row.mode) {
    case "percentage":
      return `${row.percent}% of organisations`;
    case "allowlist":
      return `${row.allowlist.length} named organisation${row.allowlist.length === 1 ? "" : "s"}`;
    case "internal":
      return "Internal organisations";
    case "trial":
      return "Organisations on a trial";
    case "region":
      return `Region ${row.target_region ?? "—"}`;
    case "scheduled":
      return row.starts_at
        ? `Scheduled from ${row.starts_at.slice(0, 16).replace("T", " ")}`
        : "Scheduled";
    case "immediate":
      return "Everyone";
    default:
      return row.mode;
  }
}

/** Maps a stale-edit refusal (SQLSTATE 40001) to an actionable message. */
export function isStaleRolloutError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("changed since you opened it");
}
