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
  }[];
  history: {
    id: number;
    action: string;
    entityId: string;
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
] as const;
export type AuditCategory = (typeof auditCategories)[number];
export const auditCategoryLabels: Record<AuditCategory, string> = {
  security: "Security and access",
  configuration: "Configuration",
  commercial: "Commercial",
  customers: "Customers",
  support: "Support",
};
export type AuditRow = {
  id: number;
  action: string;
  category: AuditCategory;
  entityType: string;
  entityId: string;
  reason: string;
  actor: string | null;
  before: JsonValue;
  after: JsonValue;
  at: string;
  rowHash: string | null;
};
export type AuditPage = { total: number; page: number; pageSize: number; rows: AuditRow[] };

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
