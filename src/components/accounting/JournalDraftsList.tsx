import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useFormat } from "@/hooks/use-format";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  deleteJournalDraft,
  duplicateJournalAsDraft,
  getJournalDraftHistory,
  listJournalDrafts,
  type JournalDraftSummary,
} from "@/lib/accounting/journal-drafts.functions";
import { DRAFT_EVENT_LABELS, type JournalDraftEvent } from "@/lib/accounting/journal-drafts";

/** Saved journal drafts: not posted, no journal number, no effect on the ledger. */
export function JournalDraftsList({
  companyId,
  currency,
  canManage,
}: {
  companyId: string;
  currency: string;
  canManage: boolean;
}) {
  const fmt = useFormat();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const fetchDrafts = useServerFn(listJournalDrafts);
  const remove = useServerFn(deleteJournalDraft);
  const duplicate = useServerFn(duplicateJournalAsDraft);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<JournalDraftSummary | null>(null);

  const draftsQ = useQuery({
    queryKey: ["journal-drafts", companyId, search.trim(), page],
    queryFn: () => fetchDrafts({ data: { companyId, status: "draft", search, page } }),
    placeholderData: (previous) => previous,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["journal-drafts", companyId] });

  const deleteM = useMutation({
    mutationFn: (draft: JournalDraftSummary) =>
      remove({ data: { companyId, draftId: draft.id, expectedVersion: draft.version } }),
    onSuccess: async () => {
      setPendingDelete(null);
      await refresh();
      toast.success("Draft deleted. Its history is kept.");
    },
    onError: (e) => {
      setPendingDelete(null);
      toast.error(friendlyAuthError(e));
    },
  });

  const duplicateM = useMutation({
    mutationFn: (draftId: string) =>
      duplicate({ data: { companyId, sourceKind: "draft", sourceId: draftId } }),
    onSuccess: async (copy) => {
      await refresh();
      toast.success("Copy saved as a new draft dated today.");
      await navigate({ to: "/accounting/journals/drafts/$draftId", params: { draftId: copy.id } });
    },
    onError: (e) => toast.error(friendlyAuthError(e)),
  });

  const data = draftsQ.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <CardTitle>Drafts</CardTitle>
          <CardDescription>
            Saved journals that are not posted. Drafts have no journal number and do not affect the
            ledger or reports.
          </CardDescription>
        </div>
        <Input
          aria-label="Search drafts"
          className="h-9 w-full sm:w-56"
          placeholder="Search narration or reference"
          value={search}
          onChange={(e) => {
            setPage(0);
            setSearch(e.target.value);
          }}
        />
      </CardHeader>
      <CardContent>
        {draftsQ.isPending ? (
          <p className="py-2 text-sm text-muted-foreground">Loading drafts…</p>
        ) : draftsQ.isError ? (
          <QueryErrorState queries={[draftsQ]} title="Could not load drafts" />
        ) : data && data.total === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">
            {search.trim() ? "No drafts match this search." : "No saved drafts."}
          </p>
        ) : data ? (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <Table aria-label="Journal drafts">
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Narration</TableHead>
                    <TableHead>Reference</TableHead>
                    <TableHead className="text-right">Debits</TableHead>
                    <TableHead className="text-right">Credits</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.drafts.map((draft) => (
                    <TableRow key={draft.id}>
                      <TableCell className="whitespace-nowrap">
                        {fmt.date(draft.journalDate)}
                      </TableCell>
                      <TableCell className="max-w-[260px] truncate">
                        <Link
                          to="/accounting/journals/drafts/$draftId"
                          params={{ draftId: draft.id }}
                          className="hover:underline"
                        >
                          {draft.memo || "Untitled draft"}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-[160px] truncate">
                        {draft.reference || "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt.amount(draft.debitMinor, currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt.amount(draft.creditMinor, currency)}
                      </TableCell>
                      <TableCell className="space-x-1 whitespace-nowrap">
                        <StatusBadge status="draft" />
                        {draft.balanced ? null : (
                          <span className="text-xs text-muted-foreground">Out of balance</span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <div className="flex justify-end gap-1">
                          <Button asChild size="sm" variant="outline">
                            <Link
                              to="/accounting/journals/drafts/$draftId"
                              params={{ draftId: draft.id }}
                              aria-label={`${canManage ? "Edit" : "Open"} draft ${draft.memo || draft.journalDate}`}
                            >
                              {canManage ? "Edit" : "Open"}
                            </Link>
                          </Button>
                          {canManage ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={duplicateM.isPending}
                                onClick={() => duplicateM.mutate(draft.id)}
                              >
                                Duplicate
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setPendingDelete(draft)}
                              >
                                Delete
                              </Button>
                            </>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {pages > 1 ? (
              <nav className="flex items-center justify-between text-sm" aria-label="Draft pages">
                <span className="text-muted-foreground">
                  {data.total} drafts · page {page + 1} of {pages}
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page === 0}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page >= pages - 1}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </nav>
            ) : null}
          </div>
        ) : null}
      </CardContent>
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => (open ? undefined : setPendingDelete(null))}
        title="Delete this draft?"
        description="The draft is removed from the list. Nothing was posted, and its history is kept."
        confirmLabel="Delete draft"
        tone="destructive"
        pending={deleteM.isPending}
        onConfirm={() => {
          if (pendingDelete) deleteM.mutate(pendingDelete);
        }}
      />
    </Card>
  );
}

/** Timeline of the draft a posted journal came from. */
export function JournalDraftTimeline({ events }: { events: JournalDraftEvent[] }) {
  const fmt = useFormat();
  if (events.length === 0) return null;
  return (
    <section aria-label="Draft history" className="space-y-1">
      <h4 className="text-sm font-medium">History</h4>
      <ol className="space-y-1 text-sm">
        {events.map((event) => (
          <li key={event.id} className="flex flex-wrap gap-x-2">
            <span className="font-medium">{DRAFT_EVENT_LABELS[event.action]}</span>
            <span className="text-muted-foreground">
              by {event.actorName} · {fmt.dateTime(event.createdAt)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Loads and shows the draft history behind a posted journal, if it was posted from a draft. */
export function PostedJournalDraftHistory({
  companyId,
  journalId,
}: {
  companyId: string;
  journalId: string;
}) {
  const fetchHistory = useServerFn(getJournalDraftHistory);
  const historyQ = useQuery({
    queryKey: ["journal-draft-history", companyId, journalId],
    queryFn: () => fetchHistory({ data: { companyId, journalId } }),
  });
  if (historyQ.isError) {
    return <QueryErrorState queries={[historyQ]} title="Could not load the draft history" />;
  }
  if (!historyQ.data?.draftId) return null;
  return (
    <div className="space-y-1">
      {historyQ.data.reference ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Reference:</span> {historyQ.data.reference}
        </p>
      ) : null}
      <JournalDraftTimeline events={historyQ.data.events} />
    </div>
  );
}
