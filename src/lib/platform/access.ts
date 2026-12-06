import { z } from "zod";
import type { JsonValue } from "./catalog";

/**
 * Platform access administration and audit search. The database owns every decision: the
 * permission catalogue, the built-in role lists (also used by private.platform_can), who may
 * change roles (platform owners only) and who may read the audit log (audit.view).
 */

export type PermissionEntry = { key: string; area: string; label: string; privileged: boolean };
export type AccessOverview = {
  canManage: boolean;
  me: string;
  catalogue: PermissionEntry[];
  builtinRoles: { role: string; label: string; permissions: string[]; holders: number }[];
  customRoles: {
    id: string;
    name: string;
    permissions: string[];
    createdAt: string;
    assignments: number;
  }[];
  staff: {
    userId: string;
    name: string;
    email: string;
    builtinRole: string | null;
    customRoles: { assignmentId: string; roleId: string; name: string; assignedAt: string }[];
    mfa: boolean;
    status: string;
    lastSignInAt: string | null;
    /** Latest sign-in or session refresh. */
    lastActiveAt?: string | null;
  }[];
  history: {
    id: number;
    action: string;
    entityId: string;
    entityLabel?: string | null;
    changes?: { added: string[]; removed: string[]; created: boolean } | null;
    reason: string;
    actor: string | null;
    at: string;
  }[];
};

export const auditCategories = [
  "security",
  "configuration",
  "commercial",
  "customers",
  "support",
  "system",
] as const;
export type AuditCategory = (typeof auditCategories)[number];
export const auditCategoryLabels: Record<AuditCategory, string> = {
  security: "Security and access",
  configuration: "Configuration",
  commercial: "Commercial",
  customers: "Customers",
  support: "Support",
  system: "System jobs",
};
export type AuditRow = {
  id: number;
  action: string;
  category: AuditCategory;
  entityType: string;
  entityId: string;
  /** Readable name of the record (role, plan, offer title, business); null when none is known. */
  entityLabel?: string | null;
  reason: string;
  actor: string | null;
  before: JsonValue;
  after: JsonValue;
  at: string;
  rowHash: string | null;
};
export type AuditPage = {
  total: number;
  /** True when more than `total` (10,000) entries match; narrow the filters to see an exact count. */
  totalCapped?: boolean;
  page: number;
  pageSize: number;
  rows: AuditRow[];
};

const auditVerbs: Record<string, string> = {
  save: "saved",
  saved: "saved",
  created: "created",
  create: "created",
  updated: "updated",
  assign: "assigned",
  assigned: "assigned",
  revoke: "revoked",
  cancelled: "ended",
  withdrawn: "withdrawn",
  accepted: "accepted by customer",
  rejected: "declined by customer",
  suspended: "suspended",
  resumed: "resumed",
  activated: "turned on",
  eligibility_changed: "eligibility changed",
  limits_updated: "features and limits updated",
  extend_trial: "trial extended",
  succeed: "run succeeded",
  fail: "run failed",
};
const auditSubjects: Record<string, string> = {
  role: "Role",
  plan: "Plan",
  addon: "Add-on",
  coupon: "Promotion code",
  offer: "Offer",
  subscription: "Subscription",
  job: "Scheduled job",
};

/** "role.save" → "Role saved"; unknown actions fall back to a tidied version of the key. */
export function auditActionLabel(action: string): string {
  const [subject = "", ...rest] = action.split(".");
  const verb = rest.join(".");
  const noun = auditSubjects[subject] ?? subject.replaceAll("_", " ");
  const done = auditVerbs[verb] ?? verb.replaceAll("_", " ").replaceAll(".", " ");
  const label = `${noun} ${done}`.trim();
  return label.charAt(0).toUpperCase() + label.slice(1);
}

type JsonObject = { [key: string]: JsonValue };
const isObject = (v: JsonValue | undefined): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const show = (v: JsonValue | undefined) =>
  v === null || v === undefined ? "empty" : typeof v === "string" ? v : JSON.stringify(v);
const ignoredKeys = new Set(["updated_at", "row_version", "created_at"]);

/**
 * Plain-language differences between two audit snapshots, for the top of "Show changes".
 * Lists are compared as sets ("Added: x", "Removed: y"); other fields as "field: old → new".
 */
export function auditChangeSummary(before: JsonValue, after: JsonValue): string[] {
  if (before === null && after !== null) return ["Created"];
  if (after === null && before !== null) return ["Removed"];
  if (!isObject(before) || !isObject(after)) return [];
  const lines: string[] = [];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const key of keys) {
    if (ignoredKeys.has(key)) continue;
    const a = before[key];
    const b = after[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    const field = key.replaceAll("_", " ");
    if (Array.isArray(a) && Array.isArray(b)) {
      const was = new Set(a.map((x) => JSON.stringify(x)));
      const now = new Set(b.map((x) => JSON.stringify(x)));
      const added = [...now].filter((x) => !was.has(x)).map((x) => show(JSON.parse(x)));
      const removed = [...was].filter((x) => !now.has(x)).map((x) => show(JSON.parse(x)));
      if (added.length) lines.push(`${field} added: ${added.join(", ")}`);
      if (removed.length) lines.push(`${field} removed: ${removed.join(", ")}`);
      continue;
    }
    lines.push(`${field}: ${show(a)} → ${show(b)}`);
  }
  return lines;
}

/** Staff-facing message for a failed audit search: never the raw database text. */
export function auditLoadErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (/statement timeout|canceling statement/i.test(text))
    return "The search took too long. Choose a shorter date range or a staff member, then try again.";
  return "The audit log could not be loaded. Try again in a moment.";
}

const reason = z.string().trim().min(3, "Enter a reason of at least 3 characters").max(1000);
export const saveRoleInput = z
  .object({
    id: z.string().uuid().nullable(),
    name: z.string().trim().min(3, "Role names are 3-60 characters").max(60),
    permissions: z
      .array(z.string().regex(/^[a-z]+\.(view|manage)$/))
      .min(1, "Choose at least one permission")
      .max(40),
    reason,
  })
  .strict();
export const assignRoleInput = z
  .object({ userId: z.string().uuid(), roleId: z.string().uuid(), reason })
  .strict();
export const revokeRoleInput = z.object({ id: z.string().uuid(), reason }).strict();
export const auditSearchInput = z
  .object({
    category: z.enum(auditCategories).nullable(),
    action: z.string().trim().max(80).nullable(),
    actor: z.string().trim().max(80).nullable(),
    from: z.string().datetime({ offset: true }).nullable(),
    to: z.string().datetime({ offset: true }).nullable(),
    page: z.number().int().min(0).max(10_000),
  })
  .strict();

/** Catalogue entries grouped by area, in catalogue order. */
export function groupCatalogue(catalogue: readonly PermissionEntry[]) {
  const groups: { area: string; entries: PermissionEntry[] }[] = [];
  for (const entry of catalogue) {
    const group = groups.find((g) => g.area === entry.area);
    if (group) group.entries.push(entry);
    else groups.push({ area: entry.area, entries: [entry] });
  }
  return groups;
}

/** Selecting "manage" also needs "view" in the same area, so the pages that manage can load. */
export function withViewPermissions(
  keys: readonly string[],
  catalogue: readonly PermissionEntry[],
) {
  const set = new Set(keys);
  for (const key of keys) {
    if (key.endsWith(".manage")) {
      const view = key.replace(/\.manage$/, ".view");
      if (catalogue.some((c) => c.key === view)) set.add(view);
    }
  }
  return catalogue.map((c) => c.key).filter((k) => set.has(k));
}

export type AuditSearch = {
  category?: AuditCategory | undefined;
  action?: string | undefined;
  actor?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page?: number | undefined;
};
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
export function parseAuditSearch(raw: Record<string, unknown>): AuditSearch {
  const text = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : undefined;
  const category = auditCategories.find((c) => c === raw["category"]);
  const from =
    typeof raw["from"] === "string" && dayPattern.test(raw["from"]) ? raw["from"] : undefined;
  const to = typeof raw["to"] === "string" && dayPattern.test(raw["to"]) ? raw["to"] : undefined;
  const pageNumber = Number(raw["page"]);
  const page =
    Number.isInteger(pageNumber) && pageNumber > 1 && pageNumber < 10_000 ? pageNumber : undefined;
  const action = text(raw["action"]);
  const actor = text(raw["actor"]);
  return {
    ...(category ? { category } : {}),
    ...(action ? { action } : {}),
    ...(actor ? { actor } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(page ? { page } : {}),
  };
}

/** Day filters are whole UTC days: from the start of "from" to the end of "to". */
export function auditRange(search: Pick<AuditSearch, "from" | "to">) {
  const end = search.to ? new Date(`${search.to}T00:00:00.000Z`) : null;
  if (end) end.setUTCDate(end.getUTCDate() + 1);
  return {
    from: search.from ? `${search.from}T00:00:00.000Z` : null,
    to: end ? end.toISOString() : null,
  };
}

export const builtinRoleLabels: Record<string, string> = {
  platform_owner: "Platform owner",
  platform_finance: "Finance",
  platform_support: "Support",
};

export const accessTabs = ["staff", "roles", "history"] as const;
export type AccessTab = (typeof accessTabs)[number];
export function parseAccessSearch(raw: Record<string, unknown>): {
  tab?: Exclude<AccessTab, "staff"> | undefined;
} {
  const tab = accessTabs.find(
    (t): t is Exclude<AccessTab, "staff"> => t === raw["tab"] && t !== "staff",
  );
  return tab ? { tab } : {};
}

/** "Role 'QA Read Only' created: 3 permissions" style line for the access history. */
export function accessHistoryTitle(h: AccessOverview["history"][number]): string {
  const name = h.entityLabel ? ` '${h.entityLabel}'` : "";
  if (h.action === "role.save" && h.changes) {
    if (h.changes.created)
      return `Role${name} created: ${h.changes.added.length} permission${h.changes.added.length === 1 ? "" : "s"}`;
    const parts = [
      h.changes.added.length ? `added ${h.changes.added.join(", ")}` : "",
      h.changes.removed.length ? `removed ${h.changes.removed.join(", ")}` : "",
    ].filter(Boolean);
    return `Role${name} updated${parts.length ? `: ${parts.join("; ")}` : ""}`;
  }
  if (h.action === "role.assign")
    return `Role assigned${h.entityLabel ? ` to ${h.entityLabel}` : ""}`;
  if (h.action === "role.revoke")
    return `Role removed${h.entityLabel ? ` from ${h.entityLabel}` : ""}`;
  return `${auditActionLabel(h.action)}${name}`;
}
