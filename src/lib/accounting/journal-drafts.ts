/**
 * Journal drafts: shared types and pure helpers. Amounts are whole minor units; totals use
 * BigInt so they never pass through floating point. The database (save_journal_draft /
 * post_journal_draft → post_journal) is the authority; these helpers only describe drafts.
 */

export type JournalDraftStatus = "draft" | "posted" | "deleted";

export type JournalDraftLineInput = {
  accountId: string;
  description: string;
  debitMinor: number;
  creditMinor: number;
};

export type JournalDraftEvent = {
  id: string;
  action: "created" | "updated" | "duplicated" | "deleted" | "posted";
  actorName: string;
  version: number;
  createdAt: string;
  journalId: string | null;
};

export const DRAFT_EVENT_LABELS: Record<JournalDraftEvent["action"], string> = {
  created: "Draft created",
  updated: "Draft edited",
  duplicated: "Created as a copy",
  deleted: "Draft deleted",
  posted: "Posted to the ledger",
};

export function isDraftEventAction(value: unknown): value is JournalDraftEvent["action"] {
  return (
    value === "created" ||
    value === "updated" ||
    value === "duplicated" ||
    value === "deleted" ||
    value === "posted"
  );
}

export function isDraftStatus(value: unknown): value is JournalDraftStatus {
  return value === "draft" || value === "posted" || value === "deleted";
}

/** Reads stored draft lines defensively; malformed entries are skipped, never coerced. */
export function readDraftLines(value: unknown): JournalDraftLineInput[] {
  if (!Array.isArray(value)) return [];
  const lines: JournalDraftLineInput[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const debit = minorOf(row["debit_minor"]);
    const credit = minorOf(row["credit_minor"]);
    if (debit === null || credit === null) continue;
    lines.push({
      accountId: typeof row["account_id"] === "string" ? row["account_id"] : "",
      description: typeof row["description"] === "string" ? row["description"] : "",
      debitMinor: debit,
      creditMinor: credit,
    });
  }
  return lines;
}

function minorOf(value: unknown): number | null {
  if (value === null || value === undefined) return 0;
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export type DraftTotals = { debit: bigint; credit: bigint; difference: bigint; balanced: boolean };

export function draftTotals(lines: readonly JournalDraftLineInput[]): DraftTotals {
  let debit = 0n;
  let credit = 0n;
  for (const line of lines) {
    debit += BigInt(line.debitMinor);
    credit += BigInt(line.creditMinor);
  }
  return { debit, credit, difference: debit - credit, balanced: debit === credit && debit > 0n };
}

/** Why a draft cannot be posted yet, in the order a user should fix it; empty when it can. */
export function draftPostingBlockers(lines: readonly JournalDraftLineInput[]): string[] {
  const used = lines.filter((l) => l.accountId || l.debitMinor > 0 || l.creditMinor > 0);
  const blockers: string[] = [];
  if (used.some((l) => !l.accountId)) blockers.push("Every line with an amount needs an account.");
  if (used.some((l) => l.debitMinor > 0 && l.creditMinor > 0)) {
    blockers.push("A line cannot have both a debit and a credit.");
  }
  if (used.filter((l) => l.debitMinor > 0 || l.creditMinor > 0).length < 2) {
    blockers.push("Add at least two lines with amounts.");
  }
  const totals = draftTotals(used);
  if (!totals.balanced) blockers.push("Debits and credits must be equal.");
  return blockers;
}
