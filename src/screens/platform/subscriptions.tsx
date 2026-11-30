import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Download, Search, X } from "lucide-react";
import { toast } from "sonner";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { SortableHead } from "@/components/common/sortable-head";
import { EmptyState, ListSkeleton } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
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
import { friendlyAuthError } from "@/lib/auth-helpers";
import { csvCell } from "@/lib/platform/catalog";
import { getPlatformContext } from "@/lib/platform/platform.functions";
import { listPlatformSubscriptions } from "@/lib/platform/subscriptions.functions";
import {
  daysUntil,
  providerLabels,
  statusLabel,
  subscriptionStatuses,
  toListInput,
  type SubscriptionRow,
  type SubscriptionSearch,
  type SubscriptionSort,
} from "@/lib/platform/subscriptions";
import { formatDay, formatPrice } from "@/lib/platform/subscription-format";
import { cn } from "@/lib/utils";

const selectClass =
  "h-9 rounded-md border border-input bg-background px-2.5 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const EXPORT_LIMIT = 2000;

function renewalText(row: SubscriptionRow): { primary: string; secondary: string | null } {
  if (!row.renewsAt) return { primary: "—", secondary: null };
  const days = daysUntil(row.renewsAt);
  const label =
    row.status === "trialing"
      ? "Trial ends"
      : row.cancelAtPeriodEnd
        ? "Ends"
        : row.status === "active" || row.status === "past_due"
          ? "Renews"
          : "Period end";
  const relative =
    days == null ? null : days < 0 ? `${-days}d ago` : days === 0 ? "today" : `in ${days}d`;
  return {
    primary: formatDay(row.renewsAt),
    secondary: relative ? `${label} ${relative}` : label,
  };
}

function exportRows(rows: SubscriptionRow[]): string {
  const header = [
    "Company",
    "Company ID",
    "Plan",
    "Status",
    "Billing cycle",
    "Currency",
    "Amount (minor units)",
    "Started",
    "Trial ends",
    "Current period end",
    "Cancels at period end",
    "Provider",
    "Provider reference",
    "Complimentary grant",
    "Last payment",
    "Last payment status",
  ];
  const lines = rows.map((r) =>
    [
      r.companyName,
      r.companyId,
      r.planCode,
      r.status,
      r.billingInterval ?? "",
      r.currency ?? "",
      r.unitAmountMinor ?? "",
      r.startedAt ?? "",
      r.trialEndsAt ?? "",
      r.currentPeriodEnd ?? "",
      r.cancelAtPeriodEnd ? "yes" : "no",
      r.provider,
      r.providerSubscriptionId ?? "",
      r.complimentaryGrant ? "yes" : "no",
      r.lastPaymentAt ?? "",
      r.lastPaymentStatus ?? "",
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.map(csvCell).join(","), ...lines].join("\r\n");
}

/**
 * All customer subscriptions with search, status, plan and provider filters,
 * server-side sorting and pagination. Filters live in the URL so a view can be
 * shared, reloaded and navigated with Back.
 */
export function PlatformSubscriptionsScreen({
  search,
  onSearch,
}: {
  search: SubscriptionSearch;
  onSearch: (next: SubscriptionSearch) => void;
}) {
  const loadContext = useServerFn(getPlatformContext);
  const context = useQuery({
    queryKey: ["platform", "context"],
    queryFn: () => loadContext(),
    staleTime: 30000,
    retry: false,
  });
  const list = useServerFn(listPlatformSubscriptions);
  const input = toListInput(search);
  const canView = context.data?.permissions.includes("subscriptions.view") ?? false;
  const query = useQuery({
    queryKey: ["platform", "subscriptions", input],
    queryFn: () => list({ data: input }),
    enabled: canView,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const [term, setTerm] = useState(search.q ?? "");
  useEffect(() => setTerm(search.q ?? ""), [search.q]);
  const [exporting, setExporting] = useState(false);

  const filtersActive = !!(search.q || search.status || search.plan || search.provider);
  const update = (patch: Partial<SubscriptionSearch>) =>
    onSearch({ ...search, ...patch, page: undefined });
  const sortBy = (key: SubscriptionSort) => {
    const active = (search.sort ?? "renewal") === key;
    const dir = active ? ((search.dir ?? "asc") === "asc" ? "desc" : "asc") : "asc";
    onSearch({ ...search, sort: key, dir, page: undefined });
  };
  const sortProps = (key: SubscriptionSort) => ({
    active: (search.sort ?? "renewal") === key,
    dir: (search.sort ?? "renewal") === key ? (search.dir ?? "asc") : ("asc" as const),
    onSort: () => sortBy(key),
  });

  async function exportCsv() {
    setExporting(true);
    try {
      const rows: SubscriptionRow[] = [];
      let total = 0;
      for (let page = 0; rows.length < EXPORT_LIMIT; page += 1) {
        const result = await list({ data: { ...input, page } });
        total = result.total;
        rows.push(...result.rows);
        if (result.rows.length === 0 || rows.length >= result.total) break;
      }
      const blob = new Blob([exportRows(rows.slice(0, EXPORT_LIMIT))], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `streakbooks-subscriptions-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(
        total > EXPORT_LIMIT
          ? `Exported the first ${EXPORT_LIMIT} of ${total} subscriptions. Narrow the filters to export the rest.`
          : `Exported ${Math.min(rows.length, total)} subscriptions.`,
      );
    } catch (error) {
      toast.error(friendlyAuthError(error));
    } finally {
      setExporting(false);
    }
  }

  if (context.isError) {
    return <QueryErrorState queries={[context]} title="Could not verify platform access" />;
  }
  if (!context.isSuccess) return <ListSkeleton rows={6} columns={6} />;
  if (!canView) {
    return (
      <EmptyState
        title="Subscriptions are not part of your role"
        description="Ask a platform owner for subscription access if you need to review customer subscriptions."
      />
    );
  }

  const data = query.data;
  const pageSize = data?.pageSize ?? 25;
  const page = input.page;
  const first = data && data.total > 0 ? page * pageSize + 1 : 0;
  const last = data ? Math.min(data.total, (page + 1) * pageSize) : 0;
  const counts = data?.statusCounts ?? {};
  const allCount = Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0);

  return (
    <ListWorkspace
      title="Subscriptions"
      description="Every customer subscription, its renewal and its latest payment. Open a customer to manage trials, access and limits."
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={() => void exportCsv()}
          disabled={exporting || !data || data.total === 0}
        >
          <Download className="size-4" aria-hidden />
          {exporting ? "Exporting…" : "Export CSV"}
        </Button>
      }
      subnav={
        <nav aria-label="Subscription status" className="flex gap-1 overflow-x-auto border-b">
          {[undefined, ...subscriptionStatuses].map((status) => {
            const active = search.status === status;
            const count = status ? (counts[status] ?? 0) : allCount;
            return (
              <Link
                key={status ?? "all"}
                to="/platform/subscriptions"
                search={{ ...search, status, page: undefined }}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "border-primary font-semibold text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {status ? statusLabel(status) : "All"}
                <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
                  {data ? count : "–"}
                </span>
              </Link>
            );
          })}
        </nav>
      }
      toolbar={
        <div className="flex flex-wrap items-end gap-2">
          <form
            role="search"
            className="flex min-w-0 flex-1 basis-64 items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              update({ q: term.trim() || undefined });
            }}
          >
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search subscriptions</span>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={term}
                maxLength={160}
                onChange={(event) => setTerm(event.target.value)}
                placeholder="Customer, plan or provider reference"
                className="h-9 pl-8"
              />
            </label>
            <Button type="submit" size="sm" variant="secondary">
              Search
            </Button>
          </form>
          <label className="text-xs text-muted-foreground">
            <span className="mb-1 block">Plan</span>
            <select
              className={selectClass}
              value={search.plan ?? ""}
              onChange={(event) => update({ plan: event.target.value || undefined })}
            >
              <option value="">All plans</option>
              {/* lookup-fixed-enum: Plans currently in use, returned with the list. */}
              {(data?.plans ?? []).map((plan) => (
                <option key={plan.code} value={plan.code}>
                  {plan.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted-foreground">
            <span className="mb-1 block">Billing provider</span>
            <select
              className={selectClass}
              value={search.provider ?? ""}
              onChange={(event) =>
                update({
                  provider: (event.target.value || undefined) as SubscriptionSearch["provider"],
                })
              }
            >
              <option value="">All providers</option>
              <option value="stripe">Stripe</option>
              <option value="razorpay">Razorpay</option>
              <option value="none">No card (manual)</option>
            </select>
          </label>
          {filtersActive ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1"
              onClick={() => {
                setTerm("");
                onSearch({ sort: search.sort, dir: search.dir });
              }}
            >
              <X className="size-4" aria-hidden /> Clear filters
            </Button>
          ) : null}
        </div>
      }
    >
      {query.isError ? (
        <QueryErrorState queries={[query]} title="Could not load subscriptions" />
      ) : !data ? (
        <ListSkeleton rows={6} columns={6} />
      ) : data.total === 0 ? (
        filtersActive ? (
          <EmptyState
            title="No subscriptions match these filters"
            description="Try a different search, or clear the filters to see every subscription."
            actionLabel="Clear filters"
            onActionClick={() => {
              setTerm("");
              onSearch({});
            }}
          />
        ) : (
          <EmptyState
            title="No customer subscriptions yet"
            description="Subscriptions appear here when a business starts a trial or subscribes. Demo companies are not listed."
          />
        )
      ) : (
        <div className="space-y-3">
          <TableCard>
            <Table aria-label="Subscriptions" aria-busy={query.isFetching || undefined}>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Customer" {...sortProps("company")} />
                  <SortableHead label="Plan" {...sortProps("plan")} />
                  <SortableHead label="Status" {...sortProps("status")} />
                  <SortableHead label="Renewal / expiry" {...sortProps("renewal")} />
                  <SortableHead label="Price" align="right" {...sortProps("value")} />
                  <TableHead>Last payment</TableHead>
                  <TableHead>Billing provider</TableHead>
                  <SortableHead label="Started" {...sortProps("started")} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((row) => {
                  const renewal = renewalText(row);
                  return (
                    <TableRow key={row.companyId}>
                      <TableCell className="min-w-48">
                        <Link
                          to="/platform/subscriptions/$companyId"
                          params={{ companyId: row.companyId }}
                          className="font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {row.companyName}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {row.countryCode ?? "Country not set"}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="block">{row.planName ?? row.planCode}</span>
                        <span className="block text-xs text-muted-foreground">
                          {row.billingInterval === "year" ? "Annual" : "Monthly"}
                          {row.scheduledPlanCode
                            ? ` · changes to ${row.scheduledPlanCode}${row.scheduledAt ? ` on ${formatDay(row.scheduledAt)}` : ""}`
                            : ""}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <StatusBadge status={row.status} label={statusLabel(row.status)} />
                          {row.complimentaryGrant ? (
                            <StatusBadge status="complimentary" showIcon={false} />
                          ) : null}
                        </div>
                        {row.cancelAtPeriodEnd ? (
                          <span className="mt-0.5 block text-xs text-warning-ink">
                            Cancels at period end
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="block tabular-nums">{renewal.primary}</span>
                        {renewal.secondary ? (
                          <span className="block text-xs text-muted-foreground">
                            {renewal.secondary}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        {formatPrice(row.unitAmountMinor, row.currency, row.billingInterval)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {row.lastPaymentAt ? (
                          <>
                            <StatusBadge
                              status={row.lastPaymentStatus ?? "unknown"}
                              showIcon={false}
                            />
                            <span className="block text-xs text-muted-foreground">
                              {formatDay(row.lastPaymentAt)}
                            </span>
                          </>
                        ) : (
                          <span className="text-xs text-muted-foreground">No payments</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className="block">{providerLabels[row.provider]}</span>
                        {row.providerSubscriptionId ? (
                          <span
                            className="block max-w-40 truncate font-mono text-xs text-muted-foreground"
                            title={row.providerSubscriptionId}
                          >
                            {row.providerSubscriptionId}
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {row.startedAt ? formatDay(row.startedAt) : "—"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableCard>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <p role="status" aria-live="polite">
              Showing {first}–{last} of {data.total}
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page === 0}
                onClick={() => onSearch({ ...search, page: page > 1 ? page : undefined })}
              >
                <ChevronLeft className="size-4" aria-hidden /> Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={last >= data.total}
                onClick={() => onSearch({ ...search, page: page + 2 })}
              >
                Next <ChevronRight className="size-4" aria-hidden />
              </Button>
            </div>
          </div>
        </div>
      )}
    </ListWorkspace>
  );
}
