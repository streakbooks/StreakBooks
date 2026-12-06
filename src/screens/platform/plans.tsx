import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, Minus, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, ListSkeleton } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Pill } from "@/components/platform/admin-ui";
import { PlanFormDialog } from "@/components/platform/catalogue/PlanFormDialog";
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
import { recordTabClass } from "@/lib/platform/admin-ui-classes";
import { getPlanFeatureMatrix } from "@/lib/platform/feature-admin.functions";
import {
  basePrice,
  includedFeatures,
  liveVersion,
  openDraft,
  saleStatus,
  saleStatusBadge,
  saleStatusLabels,
  totalSubscribers,
  type CataloguePlan,
  type PlanListSearch,
  type PlanSaleStatus,
} from "@/lib/platform/plan-catalogue";
import type { PlanFeatureMatrix } from "@/lib/platform/feature-admin";
import { getPlanCatalogue } from "@/lib/platform/plan-catalogue.functions";
import { formatMoney } from "@/lib/platform/subscription-format";

const statuses: PlanSaleStatus[] = ["on_sale", "hidden", "draft", "not_on_sale", "legacy"];

/** Every plan StreakBooks sells, its price, subscribers and versions; plus a side-by-side comparison. */
export function PlatformPlansScreen({
  search,
  onSearch,
}: {
  search: PlanListSearch;
  onSearch: (next: PlanListSearch) => void;
}) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const load = useServerFn(getPlanCatalogue);
  const loadMatrix = useServerFn(getPlanFeatureMatrix);
  const catalogue = useQuery({
    queryKey: ["platform", "plan-catalogue"],
    queryFn: () => load(),
    retry: false,
  });
  const matrix = useQuery({
    queryKey: ["platform", "plan-feature-matrix", null],
    queryFn: () => loadMatrix({ data: { planCode: null } }),
    enabled: search.view === "compare",
    retry: false,
  });
  const [term, setTerm] = useState(search.q ?? "");
  useEffect(() => setTerm(search.q ?? ""), [search.q]);
  const [creating, setCreating] = useState(false);

  const plans = useMemo(() => catalogue.data?.plans ?? [], [catalogue.data]);
  const rows = useMemo(() => {
    const text = (search.q ?? "").toLowerCase();
    return plans.filter(
      (p) =>
        (!search.status || saleStatus(p) === search.status) &&
        (!text || p.name.toLowerCase().includes(text) || p.code.includes(text)),
    );
  }, [plans, search]);

  if (catalogue.isError) {
    return <QueryErrorState queries={[catalogue]} title="Could not load plans" />;
  }
  const data = catalogue.data;
  const counts = Object.fromEntries(
    statuses.map((s) => [s, plans.filter((p) => saleStatus(p) === s).length]),
  ) as Record<PlanSaleStatus, number>;
  const templates = plans.filter((p) => p.pricingSource === "price_book" && liveVersion(p));

  return (
    <ListWorkspace
      title="Plans"
      description="What StreakBooks sells: plans, their prices, included features and versions. New subscribers get the live version; existing subscribers keep theirs."
      actions={
        data?.canManage ? (
          <Button type="button" size="sm" className="gap-2" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> New plan
          </Button>
        ) : undefined
      }
      subnav={
        <nav aria-label="Plan views" className="flex gap-1 overflow-x-auto border-b">
          <Link
            to="/platform/plans"
            search={{ ...search, view: undefined }}
            aria-current={search.view !== "compare" ? "page" : undefined}
            className={recordTabClass(search.view !== "compare")}
          >
            All plans
          </Link>
          <Link
            to="/platform/plans"
            search={{ view: "compare" }}
            aria-current={search.view === "compare" ? "page" : undefined}
            className={recordTabClass(search.view === "compare")}
          >
            Compare plans on sale
          </Link>
        </nav>
      }
      toolbar={
        search.view === "compare" ? undefined : (
          <div className="flex flex-wrap items-center gap-2">
            <form
              role="search"
              className="flex min-w-0 flex-1 basis-64 items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                onSearch({ ...search, q: term.trim() || undefined });
              }}
            >
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Search plans</span>
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={term}
                  maxLength={80}
                  onChange={(event) => setTerm(event.target.value)}
                  placeholder="Plan name or code"
                  className="h-9 pl-8"
                />
              </label>
              <Button type="submit" size="sm" variant="secondary">
                Search
              </Button>
            </form>
            <div role="group" aria-label="Plan status" className="flex flex-wrap gap-1">
              {([undefined, ...statuses] as (PlanSaleStatus | undefined)[]).map((status) => (
                <Button
                  key={status ?? "all"}
                  type="button"
                  size="sm"
                  variant={search.status === status ? "default" : "ghost"}
                  aria-pressed={search.status === status}
                  onClick={() => onSearch({ ...search, status })}
                >
                  {status ? saleStatusLabels[status] : "All"}
                  <span className="ml-1 tabular-nums opacity-70">
                    {data ? (status ? counts[status] : plans.length) : "–"}
                  </span>
                </Button>
              ))}
            </div>
          </div>
        )
      }
    >
      {!data ? (
        <ListSkeleton rows={6} columns={6} />
      ) : search.view === "compare" ? (
        matrix.isError ? (
          <QueryErrorState queries={[matrix]} title="Could not load plan features" />
        ) : !matrix.data ? (
          <ListSkeleton rows={8} columns={4} />
        ) : (
          <ComparePlans plans={plans} matrix={matrix.data} />
        )
      ) : rows.length === 0 ? (
        <EmptyState
          title="No plans match"
          description="Try a different search or status."
          actionLabel="Show all plans"
          onActionClick={() => {
            setTerm("");
            onSearch({});
          }}
        />
      ) : (
        <TableCard>
          <Table aria-label="Plans">
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Monthly (base)</TableHead>
                <TableHead className="text-right">Yearly (base)</TableHead>
                <TableHead>Trial</TableHead>
                <TableHead className="text-right">Subscribers</TableHead>
                <TableHead>Versions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((plan) => {
                const live = liveVersion(plan);
                const draft = openDraft(plan);
                const status = saleStatus(plan);
                const month = basePrice(live ?? draft, "month");
                const year = basePrice(live ?? draft, "year");
                return (
                  <TableRow key={plan.code}>
                    <TableCell className="min-w-48">
                      <Link
                        to="/platform/plans/$planCode"
                        params={{ planCode: plan.code }}
                        className="font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {plan.name}
                      </Link>
                      <span className="block font-mono text-xs text-muted-foreground">
                        {plan.code}
                      </span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={saleStatusBadge[status]}
                        label={saleStatusLabels[status]}
                      />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {month ? formatMoney(month.amountMinor, month.currency) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {year ? formatMoney(year.amountMinor, year.currency) : "—"}
                    </TableCell>
                    <TableCell>{plan.trialEnabled ? `${plan.trialDays} days` : "None"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {totalSubscribers(plan)}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {live ? <Pill>Live v{live.versionNo}</Pill> : null}
                        {draft ? (
                          <Pill tone="warning">
                            {draft.status === "review" ? "In review" : "Draft"} v{draft.versionNo}
                          </Pill>
                        ) : null}
                        {!live && !draft ? <span className="text-muted-foreground">—</span> : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {creating && data ? (
        <PlanFormDialog
          plan={null}
          templates={templates}
          onClose={() => setCreating(false)}
          onSaved={async (code) => {
            setCreating(false);
            toast.success(
              "Plan created as a draft. Set its features, then ask another owner to publish it.",
            );
            await cache.invalidateQueries({ queryKey: ["platform", "plan-catalogue"] });
            await cache.invalidateQueries({ queryKey: ["platform", "plan-feature-matrix"] });
            void navigate({ to: "/platform/plans/$planCode", params: { planCode: code } });
          }}
        />
      ) : null}
    </ListWorkspace>
  );
}

function ComparePlans({ plans, matrix }: { plans: CataloguePlan[]; matrix: PlanFeatureMatrix }) {
  const onSale = plans.filter((p) => saleStatus(p) === "on_sale").sort((a, b) => a.rank - b.rank);
  if (onSale.length === 0) {
    return (
      <EmptyState
        title="No plans are on sale"
        description="Publish a version and make a plan public to compare it here."
      />
    );
  }
  const limitsByPlan = new Map(
    onSale.map((p) => {
      const live = matrix.plans
        .find((m) => m.code === p.code)
        ?.versions.find((v) => v.status === "published");
      return [p.code, live?.limits ?? {}];
    }),
  );
  const modules = [...new Set(matrix.features.map((f) => f.module))].sort();
  return (
    <TableCard>
      <Table aria-label="Plan comparison">
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-56">Feature</TableHead>
            {onSale.map((p) => {
              const month = basePrice(liveVersion(p), "month");
              return (
                <TableHead key={p.code} className="text-center">
                  <Link
                    to="/platform/plans/$planCode"
                    params={{ planCode: p.code }}
                    className="font-semibold text-foreground hover:text-primary"
                  >
                    {p.name}
                  </Link>
                  <span className="block text-xs font-normal">
                    {month ? `${formatMoney(month.amountMinor, month.currency)}/mo` : "—"}
                  </span>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {modules.map((module) => (
            <ModuleRows
              key={module}
              module={module}
              features={matrix.features.filter((f) => f.module === module)}
              plans={onSale.map((p) => ({
                code: p.code,
                limits: limitsByPlan.get(p.code) ?? {},
                included: includedFeatures(limitsByPlan.get(p.code) ?? {}, matrix.features),
              }))}
            />
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}

function ModuleRows({
  module,
  features,
  plans,
}: {
  module: string;
  features: { key: string; label: string }[];
  plans: {
    code: string;
    limits: Record<string, { enabled: boolean; limit: number | null }>;
    included: Set<string>;
  }[];
}) {
  return (
    <>
      <TableRow className="bg-muted/30 hover:bg-muted/30">
        <TableCell
          colSpan={plans.length + 1}
          className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          {module.replaceAll("_", " ")}
        </TableCell>
      </TableRow>
      {features.map((feature) => (
        <TableRow key={feature.key}>
          <TableCell>{feature.label}</TableCell>
          {plans.map((plan) => {
            const on = plan.included.has(feature.key);
            const limit = plan.limits[feature.key]?.limit ?? null;
            return (
              <TableCell key={plan.code} className="text-center">
                {on ? (
                  limit != null ? (
                    <span className="tabular-nums">{limit}</span>
                  ) : (
                    <Check className="mx-auto size-4 text-success-ink" aria-label="Included" />
                  )
                ) : (
                  <Minus
                    className="mx-auto size-4 text-muted-foreground"
                    aria-label="Not included"
                  />
                )}
              </TableCell>
            );
          })}
        </TableRow>
      ))}
    </>
  );
}
