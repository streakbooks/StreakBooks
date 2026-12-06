import { Fragment, useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, ListSkeleton } from "@/components/common/states";
import { TableCard } from "@/components/common/table-card";
import { Pill } from "@/components/platform/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ListWorkspace } from "@/components/workspace/ListWorkspace";
import {
  auditCategories,
  auditActionLabel,
  auditCategoryLabels,
  auditChangeSummary,
  auditLoadErrorMessage,
  auditRange,
  type AuditCategory,
  type AuditRow,
  type AuditSearch,
} from "@/lib/platform/access";
import { searchAuditLog } from "@/lib/platform/access.functions";
import { formatInstant } from "@/lib/platform/subscription-format";

const fieldClass =
  "flex h-9 rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The append-only administrative audit log: who changed what, when and why. Grouped into
 * security, configuration, commercial, customer and support events; filters live in the URL.
 */
export function PlatformAuditScreen({
  search,
  onSearch,
}: {
  search: AuditSearch;
  onSearch: (next: AuditSearch) => void;
}) {
  const load = useServerFn(searchAuditLog);
  const page = Math.max(0, (search.page ?? 1) - 1);
  const range = auditRange(search);
  const query = useQuery({
    queryKey: ["platform", "audit", search],
    queryFn: () =>
      load({
        data: {
          category: search.category ?? null,
          action: search.action ?? null,
          actor: search.actor ?? null,
          from: range.from,
          to: range.to,
          page,
        },
      }),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const [action, setAction] = useState(search.action ?? "");
  const [actor, setActor] = useState(search.actor ?? "");
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    setAction(search.action ?? "");
    setActor(search.actor ?? "");
  }, [search.action, search.actor]);

  if (query.isError)
    return (
      <QueryErrorState
        queries={[query]}
        title="Could not load the audit log"
        description={auditLoadErrorMessage(query.error)}
      />
    );
  const data = query.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const set = (next: Partial<AuditSearch>) => onSearch({ ...search, ...next, page: undefined });

  return (
    <ListWorkspace
      title="Audit log"
      description="Every administrative change, with who made it, when and why. Entries cannot be edited or deleted. Scheduled job runs are under System jobs."
      toolbar={
        <form
          className="flex flex-wrap items-end gap-2 text-sm"
          aria-label="Audit filters"
          onSubmit={(e) => {
            e.preventDefault();
            set({ action: action.trim() || undefined, actor: actor.trim() || undefined });
          }}
        >
          <label>
            Category
            <select
              className={`${fieldClass} mt-1`}
              value={search.category ?? ""}
              onChange={(e) =>
                set({ category: (e.target.value || undefined) as AuditCategory | undefined })
              }
            >
              <option value="">All categories</option>
              {/* lookup-fixed-enum: audit categories. */}
              {auditCategories.map((c) => (
                <option key={c} value={c}>
                  {auditCategoryLabels[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Action starts with
            <Input
              className="mt-1 h-9 w-44"
              value={action}
              maxLength={80}
              placeholder="role."
              onChange={(e) => setAction(e.target.value)}
            />
          </label>
          <label>
            Staff member
            <Input
              className="mt-1 h-9 w-44"
              value={actor}
              maxLength={80}
              onChange={(e) => setActor(e.target.value)}
            />
          </label>
          <label>
            From
            <Input
              className="mt-1 h-9"
              type="date"
              value={search.from ?? ""}
              onChange={(e) => set({ from: e.target.value || undefined })}
            />
          </label>
          <label>
            To
            <Input
              className="mt-1 h-9"
              type="date"
              value={search.to ?? ""}
              onChange={(e) => set({ to: e.target.value || undefined })}
            />
          </label>
          <Button type="submit" size="sm" variant="secondary">
            Apply
          </Button>
        </form>
      }
    >
      {!data ? (
        <ListSkeleton rows={8} columns={5} />
      ) : data.rows.length === 0 ? (
        <EmptyState
          title="No audit entries match"
          description="Try a different category, action, staff member or date range."
          actionLabel="Clear filters"
          onActionClick={() => {
            setAction("");
            setActor("");
            onSearch({});
          }}
        />
      ) : (
        <>
          <TableCard>
            <Table aria-label="Audit entries">
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Action</TableHead>
                  <TableHead>Staff member</TableHead>
                  <TableHead>Record</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead className="sr-only">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((row) => (
                  <Fragment key={row.id}>
                    <TableRow>
                      <TableCell className="whitespace-nowrap text-sm">
                        {formatInstant(row.at)}
                      </TableCell>
                      <TableCell>
                        <span className="text-sm font-medium">{auditActionLabel(row.action)}</span>
                        <span className="block font-mono text-xs text-muted-foreground">
                          {row.action}
                        </span>
                        <span className="block">
                          <Pill>{auditCategoryLabels[row.category]}</Pill>
                        </span>
                      </TableCell>
                      <TableCell className="text-sm">{row.actor ?? "System"}</TableCell>
                      <TableCell className="text-xs">
                        <span className="text-sm">{row.entityLabel ?? row.entityType}</span>
                        <span
                          className="block max-w-48 truncate font-mono text-muted-foreground"
                          title={row.entityId}
                        >
                          {row.entityLabel ? `${row.entityType} · ${row.entityId}` : row.entityId}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-72 text-sm">{row.reason}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-expanded={open === row.id}
                          onClick={() => setOpen(open === row.id ? null : row.id)}
                        >
                          {open === row.id ? "Hide changes" : "Show changes"}
                        </Button>
                      </TableCell>
                    </TableRow>
                    {open === row.id ? (
                      <TableRow>
                        <TableCell colSpan={6}>
                          <div
                            className="grid gap-3 md:grid-cols-2"
                            aria-label={`Changes for entry ${row.id}`}
                          >
                            <ChangeSummary before={row.before} after={row.after} />
                            <div>
                              <p className="text-xs font-semibold text-muted-foreground">Before</p>
                              <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted/50 p-2 text-xs">
                                {row.before == null ? "—" : JSON.stringify(row.before, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <p className="text-xs font-semibold text-muted-foreground">After</p>
                              <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted/50 p-2 text-xs">
                                {row.after == null ? "—" : JSON.stringify(row.after, null, 2)}
                              </pre>
                            </div>
                            {row.rowHash ? (
                              <p className="text-xs text-muted-foreground md:col-span-2">
                                Chain hash <span className="font-mono">{row.rowHash}</span>
                              </p>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </TableCard>
          <nav
            aria-label="Audit pages"
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
          >
            <span className="text-muted-foreground">
              {data.totalCapped ? "More than " : ""}
              {data.total} entr{data.total === 1 ? "y" : "ies"} · page {page + 1} of {pages}
              {data.totalCapped ? " · narrow the filters to see the rest" : ""}
            </span>
            <span className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page === 0}
                onClick={() => onSearch({ ...search, page: page > 1 ? page : undefined })}
              >
                Previous
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page + 1 >= pages}
                onClick={() => onSearch({ ...search, page: page + 2 })}
              >
                Next
              </Button>
            </span>
          </nav>
        </>
      )}
    </ListWorkspace>
  );
}

function ChangeSummary({
  before,
  after,
}: {
  before: AuditRow["before"];
  after: AuditRow["after"];
}) {
  const lines = auditChangeSummary(before, after);
  if (lines.length === 0) return null;
  return (
    <div className="md:col-span-2">
      <p className="text-xs font-semibold text-muted-foreground">What changed</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm" aria-label="Summary of changes">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
