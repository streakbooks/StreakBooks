import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { QueryErrorState } from "@/components/common/QueryErrorState";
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
import {
  customerStatusBadge,
  customerStatusLabels,
  customerStatuses,
  type CustomerListSearch,
  type CustomerStatus,
} from "@/lib/platform/customers";
import { getCustomerDirectory } from "@/lib/platform/customers.functions";
import { statusLabel } from "@/lib/platform/subscriptions";
import { formatDay } from "@/lib/platform/subscription-format";

const fieldClass =
  "flex h-9 rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Every organisation on StreakBooks with its plan, industry, subscription and team size. */
export function PlatformCustomersScreen({
  search,
  onSearch,
}: {
  search: CustomerListSearch;
  onSearch: (next: CustomerListSearch) => void;
}) {
  const load = useServerFn(getCustomerDirectory);
  const page = Math.max(0, (search.page ?? 1) - 1);
  const query = useQuery({
    queryKey: ["platform", "customers", search],
    queryFn: () =>
      load({
        data: {
          q: search.q ?? null,
          status: search.status ?? null,
          industry: search.industry ?? null,
          plan: search.plan ?? null,
          page,
        },
      }),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const [term, setTerm] = useState(search.q ?? "");
  useEffect(() => setTerm(search.q ?? ""), [search.q]);

  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not load organisations" />;
  }
  const data = query.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const set = (next: Partial<CustomerListSearch>) =>
    onSearch({ ...search, ...next, page: undefined });

  return (
    <ListWorkspace
      title="Organisations"
      description="Every business on StreakBooks. Open one to see its team, subscription, usage, support and audit history."
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <form
            role="search"
            className="flex min-w-0 flex-1 basis-64 items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              set({ q: term.trim() || undefined });
            }}
          >
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search organisations</span>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={term}
                maxLength={80}
                onChange={(event) => setTerm(event.target.value)}
                placeholder="Name or organisation id"
                className="h-9 pl-8"
              />
            </label>
            <Button type="submit" size="sm" variant="secondary">
              Search
            </Button>
          </form>
          <label className="text-sm">
            <span className="sr-only">Status</span>
            <select
              aria-label="Status"
              className={fieldClass}
              value={search.status ?? ""}
              onChange={(e) =>
                set({ status: (e.target.value || undefined) as CustomerStatus | undefined })
              }
            >
              <option value="">All statuses</option>
              {/* lookup-fixed-enum: organisation statuses. */}
              {customerStatuses.map((s) => (
                <option key={s} value={s}>
                  {customerStatusLabels[s]}
                </option>
              ))}
            </select>
          </label>
          <select
            aria-label="Industry"
            className={fieldClass}
            value={search.industry ?? ""}
            onChange={(e) => set({ industry: e.target.value || undefined })}
          >
            <option value="">All industries</option>
            {/* lookup-fixed-enum: industries from the directory read model. */}
            {(data?.industries ?? []).map((i) => (
              <option key={i.code} value={i.code}>
                {i.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Plan"
            className={fieldClass}
            value={search.plan ?? ""}
            onChange={(e) => set({ plan: e.target.value || undefined })}
          >
            <option value="">All plans</option>
            {/* lookup-fixed-enum: plans from the directory read model. */}
            {(data?.plans ?? []).map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      }
    >
      {!data ? (
        <ListSkeleton rows={8} columns={6} />
      ) : data.rows.length === 0 ? (
        <EmptyState
          title="No organisations match"
          description="Try a different search or filter."
          actionLabel="Clear filters"
          onActionClick={() => {
            setTerm("");
            onSearch({});
          }}
        />
      ) : (
        <>
          <TableCard>
            <Table aria-label="Organisations">
              <TableHeader>
                <TableRow>
                  <TableHead>Organisation</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Industry</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead className="text-right">Users</TableHead>
                  <TableHead>Last sign-in</TableHead>
                  <TableHead>Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="min-w-48">
                      <Link
                        to="/platform/customers/$companyId"
                        params={{ companyId: row.id }}
                        className="font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {row.name}
                      </Link>
                      <span className="block text-xs text-muted-foreground">{row.countryCode}</span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={customerStatusBadge[row.status]}
                        label={customerStatusLabels[row.status]}
                      />
                    </TableCell>
                    <TableCell className="text-sm">{row.industryName ?? "Not set"}</TableCell>
                    <TableCell className="text-sm">
                      {row.planName ?? row.planCode ?? "—"}
                      {row.subscriptionStatus ? (
                        <span className="block text-xs text-muted-foreground">
                          {statusLabel(row.subscriptionStatus)}
                          {row.subscriptionStatus === "trialing" && row.trialEndsAt
                            ? ` until ${formatDay(row.trialEndsAt)}`
                            : ""}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.members}</TableCell>
                    <TableCell className="text-sm">
                      {row.lastSignInAt ? formatDay(row.lastSignInAt) : "Never"}
                    </TableCell>
                    <TableCell className="text-sm">{formatDay(row.createdAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
          <nav
            aria-label="Organisation pages"
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
          >
            <span className="text-muted-foreground">
              {data.total} organisation{data.total === 1 ? "" : "s"} · page {page + 1} of {pages}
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
