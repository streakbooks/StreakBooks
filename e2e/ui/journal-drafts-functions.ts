// In-memory journal draft fixture: no database, no ledger. Database behaviour is covered by
// tests/integration/journal-drafts-security.sql on the full migration replay.
const scenario = () => new URLSearchParams(window.location.search);
type Line = { accountId: string; description: string; debitMinor: number; creditMinor: number };
type Draft = {
  id: string;
  status: "draft" | "posted" | "deleted";
  journalDate: string;
  memo: string;
  reference: string;
  version: number;
  lines: Line[];
  postedJournalId: string | null;
  postedJournalNumber: number | null;
};
const drafts = new Map<string, Draft>([
  [
    "draft-one",
    {
      id: "draft-one",
      status: "draft",
      journalDate: "2026-11-30",
      memo: "Accrue November rent",
      reference: "ACC-11",
      version: 2,
      lines: [
        { accountId: "rent", description: "Rent", debitMinor: 120000, creditMinor: 0 },
        { accountId: "accruals", description: "Rent", debitMinor: 0, creditMinor: 100000 },
      ],
      postedJournalId: null,
      postedJournalNumber: null,
    },
  ],
]);
export const draftCalls: string[] = [];
(window as unknown as { __draftCalls: string[] }).__draftCalls = draftCalls;

const total = (lines: Line[], key: "debitMinor" | "creditMinor") =>
  lines.reduce((sum, l) => sum + BigInt(l[key]), 0n);
function summary(d: Draft) {
  const debit = total(d.lines, "debitMinor");
  const credit = total(d.lines, "creditMinor");
  return {
    ...d,
    lineCount: d.lines.length,
    debitMinor: debit.toString(),
    creditMinor: credit.toString(),
    balanced: debit === credit && debit > 0n,
    updatedAt: "2026-11-30T09:00:00.000Z",
  };
}

export async function listJournalDrafts({ data }: { data: { search?: string; page?: number } }) {
  if (scenario().get("drafts") === "error") throw new Error("Drafts are temporarily unavailable");
  const q = (data.search ?? "").toLowerCase();
  const rows = [...drafts.values()]
    .filter((d) => d.status === "draft")
    .filter((d) => !q || d.memo.toLowerCase().includes(q) || d.reference.toLowerCase().includes(q));
  return { drafts: rows.map(summary), total: rows.length, page: data.page ?? 0, pageSize: 25 };
}
export async function getJournalDraft({ data }: { data: { draftId: string } }) {
  const d = drafts.get(data.draftId);
  if (!d) throw new Error("Draft not found.");
  return {
    ...summary(d),
    currencyCode: "",
    sourceJournalId: null,
    sourceDraftId: null,
    events: [
      {
        id: "e1",
        action: "created",
        actorName: "Priya Shah",
        version: 1,
        createdAt: "2026-11-30T08:00:00.000Z",
        journalId: null,
      },
    ],
  };
}
export async function getJournalDraftHistory() {
  return { draftId: null, reference: "", events: [] };
}
export async function saveJournalDraft({
  data,
}: {
  data: {
    draftId: string | null;
    expectedVersion: number | null;
    journalDate: string;
    memo: string;
    reference: string;
    lines: Line[];
  };
}) {
  draftCalls.push(
    `save:${data.draftId ?? "new"}:${data.expectedVersion ?? "-"}:${data.lines.length}`,
  );
  const id = data.draftId ?? `draft-${drafts.size + 1}`;
  const current = drafts.get(id);
  if (current && current.version !== data.expectedVersion) {
    throw new Error("This draft was changed by someone else. Reload it and try again.");
  }
  const next: Draft = {
    id,
    status: "draft",
    journalDate: data.journalDate,
    memo: data.memo,
    reference: data.reference,
    version: (current?.version ?? 0) + 1,
    lines: data.lines,
    postedJournalId: null,
    postedJournalNumber: null,
  };
  drafts.set(id, next);
  return { id, version: next.version };
}
export async function postJournalDraft({
  data,
}: {
  data: { draftId: string; expectedVersion: number };
}) {
  draftCalls.push(`post:${data.draftId}:${data.expectedVersion}`);
  const d = drafts.get(data.draftId)!;
  if (total(d.lines, "debitMinor") !== total(d.lines, "creditMinor")) {
    throw new Error("Debits and credits must be equal before posting");
  }
  drafts.set(d.id, {
    ...d,
    status: "posted",
    postedJournalId: "journal-42",
    postedJournalNumber: 42,
  });
  return { journalId: "journal-42", journalNumber: 42, alreadyPosted: false };
}
export async function deleteJournalDraft({ data }: { data: { draftId: string } }) {
  draftCalls.push(`delete:${data.draftId}`);
  const d = drafts.get(data.draftId)!;
  drafts.set(d.id, { ...d, status: "deleted" });
  return { ok: true as const };
}
export async function duplicateJournalAsDraft({ data }: { data: { sourceId: string } }) {
  draftCalls.push(`duplicate:${data.sourceId}`);
  const src = drafts.get(data.sourceId)!;
  const id = `draft-${drafts.size + 1}`;
  drafts.set(id, { ...src, id, version: 1, memo: `${src.memo}` });
  return { id, version: 1 };
}
