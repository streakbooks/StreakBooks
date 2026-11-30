/**
 * Chart of Accounts audit history: turns coa_audit_log snapshots (written by the
 * accounts_write_audit trigger) into readable change lines. Pure; no I/O.
 */

export type CoaAuditAction = "INSERT" | "UPDATE" | "ARCHIVE" | "RESTORE";

export type CoaAuditSnapshot = Record<string, string | number | boolean | null>;

export type CoaAuditEntry = {
  id: string;
  action: CoaAuditAction;
  actorName: string;
  createdAt: string;
  changes: CoaAuditChange[];
};

export type CoaAuditChange = { field: string; label: string; from: string; to: string };

const FIELD_LABELS: Record<string, string> = {
  code: "Code",
  name: "Name",
  description: "Description",
  kind: "Account type",
  detail_type: "Detail type",
  parent_id: "Parent account",
  default_tax_code_id: "Default tax code",
  currency_code: "Currency",
  is_header: "Header account",
  active: "Status",
  is_payment_enabled: "Payments enabled",
  show_on_dashboard_watchlist: "On dashboard watchlist",
  show_in_expense_claims: "Shown in expense claims",
  bank_name: "Bank name",
  account_number_masked: "Account number",
};

/** Fields whose raw value is an internal id; shown by a resolved label when one is supplied. */
const ID_FIELDS = new Set(["parent_id", "default_tax_code_id"]);

export const AUDIT_ACTION_LABELS: Record<CoaAuditAction, string> = {
  INSERT: "Created",
  UPDATE: "Edited",
  ARCHIVE: "Archived",
  RESTORE: "Restored",
};

export function isCoaAuditAction(value: unknown): value is CoaAuditAction {
  return value === "INSERT" || value === "UPDATE" || value === "ARCHIVE" || value === "RESTORE";
}

export function toSnapshot(value: unknown): CoaAuditSnapshot | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: CoaAuditSnapshot = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (
      raw === null ||
      typeof raw === "string" ||
      typeof raw === "number" ||
      typeof raw === "boolean"
    ) {
      out[key] = raw;
    }
  }
  return out;
}

function display(
  field: string,
  value: string | number | boolean | null | undefined,
  resolve: (field: string, id: string) => string | undefined,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (field === "active") return value ? "Active" : "Archived";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field === "kind") return String(value).replaceAll("_", " ");
  if (ID_FIELDS.has(field)) return resolve(field, String(value)) ?? "Another account";
  return String(value);
}

/**
 * Changed fields between two snapshots, in a stable, readable order. Older audit rows hold only
 * code, name, kind and active; fields absent from either side are not reported as changes.
 */
export function auditChanges(
  before: CoaAuditSnapshot | null,
  after: CoaAuditSnapshot | null,
  resolve: (field: string, id: string) => string | undefined = () => undefined,
): CoaAuditChange[] {
  if (!after) return [];
  const changes: CoaAuditChange[] = [];
  for (const field of Object.keys(FIELD_LABELS)) {
    if (!(field in after)) continue;
    if (before && !(field in before)) continue;
    const from = before ? before[field] : null;
    const to = after[field];
    if (before && from === to) continue;
    if (!before && (to === null || to === "" || to === false)) continue;
    changes.push({
      field,
      label: FIELD_LABELS[field]!,
      from: before ? display(field, from, resolve) : "—",
      to: display(field, to, resolve),
    });
  }
  return changes;
}
