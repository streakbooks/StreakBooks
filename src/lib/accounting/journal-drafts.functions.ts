import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyMember, assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import {
  draftTotals,
  isDraftEventAction,
  isDraftStatus,
  readDraftLines,
  type JournalDraftEvent,
  type JournalDraftLineInput,
  type JournalDraftStatus,
} from "@/lib/accounting/journal-drafts";

// Every write goes through a SECURITY DEFINER function (save/delete/duplicate/post_journal_draft);
// posting calls public.post_journal, the single posting path. Reads use RLS.

type Sb = Parameters<typeof assertCompanyMember>[0];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_SIZE = 25;
const MAX_MINOR = Number.MAX_SAFE_INTEGER;

export type JournalDraftSummary = {
  id: string;
  status: JournalDraftStatus;
  journalDate: string;
  memo: string;
  reference: string;
  version: number;
  lineCount: number;
  /** Whole minor units as an integer string (exact for any total). */
  debitMinor: string;
  creditMinor: string;
  balanced: boolean;
  updatedAt: string;
  postedJournalId: string | null;
  postedJournalNumber: number | null;
};

export type JournalDraftDetail = JournalDraftSummary & {
  currencyCode: string;
  lines: JournalDraftLineInput[];
  sourceJournalId: string | null;
  sourceDraftId: string | null;
  events: JournalDraftEvent[];
};

const DRAFT_COLUMNS =
  "id, status, journal_date, memo, reference, currency_code, lines, version, updated_at, posted_journal_id, source_journal_id, source_draft_id, journals!journal_drafts_posted_journal_id_fkey(journal_number)";

export const listJournalDrafts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; status?: string; search?: string; page?: number }) => {
    const page = Number.isInteger(input.page) && (input.page ?? 0) >= 0 ? input.page! : 0;
    return {
      companyId: assertUuid(input.companyId),
      status: isDraftStatus(input.status) ? input.status : ("draft" as const),
      search: (input.search ?? "")
        .replace(/[%,()]/g, " ")
        .trim()
        .slice(0, 80),
      page: Math.min(page, 10_000),
    };
  })
  .handler(async ({ data, context }) => {
    await assertCompanyMember(context.supabase, data.companyId);
    let query = context.supabase
      .from("journal_drafts" as never)
      .select(DRAFT_COLUMNS as never, { count: "exact" } as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("status" as never, data.status as never)
      .order("updated_at" as never, { ascending: false } as never)
      .range(data.page * PAGE_SIZE, data.page * PAGE_SIZE + PAGE_SIZE - 1);
    if (data.search) {
      query = query.or(
        `memo.ilike.%${data.search}%,reference.ilike.%${data.search}%` as never,
      ) as typeof query;
    }
    const { data: rows, error, count } = await query;
    if (error) throw new Error(error.message);
    return {
      drafts: records(rows).map(toSummary),
      total: count ?? 0,
      page: data.page,
      pageSize: PAGE_SIZE,
    };
  });

export const getJournalDraft = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; draftId: string }) => ({
    companyId: assertUuid(input.companyId),
    draftId: assertUuid(input.draftId, "draft"),
  }))
  .handler(async ({ data, context }): Promise<JournalDraftDetail> => {
    await assertCompanyMember(context.supabase, data.companyId);
    const { data: row, error } = await context.supabase
      .from("journal_drafts" as never)
      .select(DRAFT_COLUMNS as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("id" as never, data.draftId as never)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("Draft not found.");
    const raw = record(row);
    return {
      ...toSummary(raw),
      currencyCode: text(raw, "currency_code"),
      lines: readDraftLines(raw["lines"]),
      sourceJournalId: text(raw, "source_journal_id") || null,
      sourceDraftId: text(raw, "source_draft_id") || null,
      events: await draftEvents(context.supabase, data.companyId, { draftId: data.draftId }),
    };
  });

/** History of the draft a posted journal came from (empty when it was posted directly). */
export const getJournalDraftHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; journalId: string }) => ({
    companyId: assertUuid(input.companyId),
    journalId: assertUuid(input.journalId, "journal"),
  }))
  .handler(async ({ data, context }) => {
    await assertCompanyMember(context.supabase, data.companyId);
    const { data: row, error } = await context.supabase
      .from("journal_drafts" as never)
      .select("id, reference" as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("posted_journal_id" as never, data.journalId as never)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) return { draftId: null, reference: "", events: [] as JournalDraftEvent[] };
    const draftId = text(record(row), "id");
    return {
      draftId,
      reference: text(record(row), "reference"),
      events: await draftEvents(context.supabase, data.companyId, { draftId }),
    };
  });

type SaveInput = {
  companyId: string;
  draftId?: string | null;
  expectedVersion?: number | null;
  journalDate: string;
  memo?: string;
  reference?: string;
  lines: JournalDraftLineInput[];
};

export const saveJournalDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: SaveInput) => {
    if (!ISO_DATE.test(input.journalDate ?? "")) throw new Error("Choose a journal date.");
    if (!Array.isArray(input.lines) || input.lines.length > 500) {
      throw new Error("A journal can have at most 500 lines.");
    }
    const memo = (input.memo ?? "").trim();
    const reference = (input.reference ?? "").trim();
    if (memo.length > 500) throw new Error("The narration is longer than 500 characters.");
    if (reference.length > 100) throw new Error("The reference is longer than 100 characters.");
    return {
      companyId: assertUuid(input.companyId),
      draftId: input.draftId ? assertUuid(input.draftId, "draft") : null,
      expectedVersion:
        input.draftId && Number.isInteger(input.expectedVersion) ? input.expectedVersion! : null,
      journalDate: input.journalDate,
      memo,
      reference,
      lines: input.lines.map((line, index) => {
        for (const amount of [line.debitMinor, line.creditMinor]) {
          if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_MINOR) {
            throw new Error(`Line ${index + 1} has an invalid amount.`);
          }
        }
        return {
          account_id: line.accountId ? assertUuid(line.accountId, "account") : "",
          description: (line.description ?? "").trim().slice(0, 300),
          debit_minor: line.debitMinor,
          credit_minor: line.creditMinor,
        };
      }),
    };
  })
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "journals.manual");
    const result = await rpc(context.supabase, "save_journal_draft", {
      _company_id: data.companyId,
      _draft_id: data.draftId,
      _expected_version: data.expectedVersion,
      _payload: {
        journal_date: data.journalDate,
        memo: data.memo,
        reference: data.reference,
        lines: data.lines,
      },
    });
    return { id: text(result, "id"), version: num(result, "version") };
  });

export const deleteJournalDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; draftId: string; expectedVersion: number }) => ({
    companyId: assertUuid(input.companyId),
    draftId: assertUuid(input.draftId, "draft"),
    expectedVersion: Number.isInteger(input.expectedVersion) ? input.expectedVersion : -1,
  }))
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "journals.manual");
    await rpc(context.supabase, "delete_journal_draft", {
      _company_id: data.companyId,
      _draft_id: data.draftId,
      _expected_version: data.expectedVersion,
    });
    return { ok: true as const };
  });

export const duplicateJournalAsDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; sourceKind: string; sourceId: string }) => {
    if (input.sourceKind !== "draft" && input.sourceKind !== "journal") {
      throw new Error("Choose a draft or a posted journal to copy.");
    }
    return {
      companyId: assertUuid(input.companyId),
      sourceKind: input.sourceKind,
      sourceId: assertUuid(input.sourceId, input.sourceKind),
    };
  })
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "journals.manual");
    const result = await rpc(context.supabase, "duplicate_journal_draft", {
      _company_id: data.companyId,
      _source_kind: data.sourceKind,
      _source_id: data.sourceId,
      _journal_date: null,
    });
    return { id: text(result, "id"), version: num(result, "version") };
  });

export const postJournalDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; draftId: string; expectedVersion: number }) => ({
    companyId: assertUuid(input.companyId),
    draftId: assertUuid(input.draftId, "draft"),
    expectedVersion: Number.isInteger(input.expectedVersion) ? input.expectedVersion : -1,
  }))
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "journals.manual");
    const result = await rpc(context.supabase, "post_journal_draft", {
      _company_id: data.companyId,
      _draft_id: data.draftId,
      _expected_version: data.expectedVersion,
    });
    return {
      journalId: text(result, "journal_id"),
      journalNumber: num(result, "journal_number"),
      alreadyPosted: result["already_posted"] === true,
    };
  });

async function rpc(
  supabase: Sb,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc(name as never, args as never);
  if (error) throw new Error(error.message);
  return record(data);
}

async function draftEvents(
  supabase: Sb,
  companyId: string,
  { draftId }: { draftId: string },
): Promise<JournalDraftEvent[]> {
  const { data, error } = await supabase
    .from("journal_draft_events" as never)
    .select("id, action, actor_id, version, created_at, journal_id" as never)
    .eq("company_id" as never, companyId as never)
    .eq("draft_id" as never, draftId as never)
    .order("created_at" as never, { ascending: false } as never)
    .limit(100);
  if (error) throw new Error(error.message);
  const rows = records(data);
  const ids = [...new Set(rows.map((r) => text(r, "actor_id")).filter(Boolean))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles" as never)
      .select("id, full_name, email" as never)
      .in("id" as never, ids as never);
    for (const p of records(profiles)) {
      const label = text(p, "full_name") || text(p, "email");
      if (label) names.set(text(p, "id"), label);
    }
  }
  return rows.flatMap((r) => {
    const action = text(r, "action");
    if (!isDraftEventAction(action)) return [];
    const actor = text(r, "actor_id");
    return [
      {
        id: text(r, "id"),
        action,
        actorName: actor ? (names.get(actor) ?? "A team member") : "System",
        version: num(r, "version"),
        createdAt: text(r, "created_at"),
        journalId: text(r, "journal_id") || null,
      },
    ];
  });
}

function toSummary(row: Record<string, unknown>): JournalDraftSummary {
  const lines = readDraftLines(row["lines"]);
  const totals = draftTotals(lines);
  const status = text(row, "status");
  const posted = record(row["journals"]);
  return {
    id: text(row, "id"),
    status: isDraftStatus(status) ? status : "draft",
    journalDate: text(row, "journal_date"),
    memo: text(row, "memo"),
    reference: text(row, "reference"),
    version: num(row, "version"),
    lineCount: lines.length,
    debitMinor: totals.debit.toString(),
    creditMinor: totals.credit.toString(),
    balanced: totals.balanced,
    updatedAt: text(row, "updated_at"),
    postedJournalId: text(row, "posted_journal_id") || null,
    postedJournalNumber:
      typeof posted["journal_number"] === "number" ? posted["journal_number"] : null,
  };
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(row: Record<string, unknown>, key: string): string {
  const v = row[key];
  return typeof v === "string" ? v : "";
}

function num(row: Record<string, unknown>, key: string): number {
  const v = row[key];
  return typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : 0;
}
