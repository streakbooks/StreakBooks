import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, ListSkeleton } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { PromotionFormDialog } from "@/components/platform/catalogue/PromotionFormDialog";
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
  describeDiscount,
  eligibilitySummary,
  promotionStatusBadge,
  promotionStatusLabels,
  promotionStatuses,
  type PromotionListSearch,
  type PromotionStatus,
} from "@/lib/platform/promotions";
import { getPromotions } from "@/lib/platform/promotions.functions";
import { formatDay } from "@/lib/platform/subscription-format";

/** Every promo code: discount, who can use it, dates, usage and status. */
export function PlatformPromotionsScreen({
  search,
  onSearch,
}: {
  search: PromotionListSearch;
  onSearch: (next: PromotionListSearch) => void;
}) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const load = useServerFn(getPromotions);
  const query = useQuery({
    queryKey: ["platform", "promotions"],
    queryFn: () => load(),
    retry: false,
  });
  const [term, setTerm] = useState(search.q ?? "");
  useEffect(() => setTerm(search.q ?? ""), [search.q]);
  const [creating, setCreating] = useState(false);

  const promotions = useMemo(() => query.data?.promotions ?? [], [query.data]);
  const names = useMemo(
    () => ({
      plans: new Map((query.data?.plans ?? []).map((p) => [p.code, p.name])),
      industries: new Map((query.data?.industries ?? []).map((i) => [i.code, i.name])),
    }),
    [query.data],
  );
  const rows = useMemo(() => {
    const text = (search.q ?? "").toLowerCase();
    return promotions.filter(
      (p) =>
        (!search.status || p.status === search.status) &&
        (!text || p.code.toLowerCase().includes(text) || p.name.toLowerCase().includes(text)),
    );
  }, [promotions, search]);

  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not load promotions" />;
  }
  const data = query.data;
  const shown = promotionStatuses.filter(
    (s) => s !== "legacy" || promotions.some((p) => p.status === "legacy"),
  );

  return (
    <ListWorkspace
      title="Promotions"
      description="Promo codes customers enter at checkout. Discounts are applied by the payment provider and counted only when the provider confirms payment."
      actions={
        data?.canManage ? (
          <Button type="button" size="sm" className="gap-2" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> New promo code
          </Button>
        ) : undefined
      }
      toolbar={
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
              <span className="sr-only">Search promo codes</span>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={term}
                maxLength={80}
                onChange={(event) => setTerm(event.target.value)}
                placeholder="Code or name"
                className="h-9 pl-8"
              />
            </label>
            <Button type="submit" size="sm" variant="secondary">
              Search
            </Button>
          </form>
          <div role="group" aria-label="Promotion status" className="flex flex-wrap gap-1">
            {([undefined, ...shown] as (PromotionStatus | undefined)[]).map((status) => (
              <Button
                key={status ?? "all"}
                type="button"
                size="sm"
                variant={search.status === status ? "default" : "ghost"}
                aria-pressed={search.status === status}
                onClick={() => onSearch({ ...search, status })}
              >
                {status ? promotionStatusLabels[status] : "All"}
                <span className="ml-1 tabular-nums opacity-70">
                  {data
                    ? status
                      ? promotions.filter((p) => p.status === status).length
                      : promotions.length
                    : "–"}
                </span>
              </Button>
            ))}
          </div>
        </div>
      }
    >
      {!data ? (
        <ListSkeleton rows={6} columns={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={promotions.length === 0 ? "No promo codes yet" : "No promo codes match"}
          description={
            promotions.length === 0
              ? "Create a code to offer a discount at checkout."
              : "Try a different search or status."
          }
          {...(promotions.length > 0
            ? {
                actionLabel: "Show all promo codes",
                onActionClick: () => {
                  setTerm("");
                  onSearch({});
                },
              }
            : {})}
        />
      ) : (
        <TableCard>
          <Table aria-label="Promo codes">
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Discount</TableHead>
                <TableHead>Who can use it</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead className="text-right">Redeemed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.code}>
                  <TableCell className="min-w-40">
                    <Link
                      to="/platform/promotions/$code"
                      params={{ code: p.code }}
                      className="font-mono font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {p.code}
                    </Link>
                    {p.name && p.name !== p.code ? (
                      <span className="block text-xs text-muted-foreground">{p.name}</span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={promotionStatusBadge[p.status]}
                      label={promotionStatusLabels[p.status]}
                    />
                  </TableCell>
                  <TableCell className="min-w-48 text-sm">{describeDiscount(p)}</TableCell>
                  <TableCell className="min-w-48 text-sm">
                    {eligibilitySummary(p, names).join(" · ")}
                  </TableCell>
                  <TableCell className="text-sm">
                    {p.startsOn || p.endsOn
                      ? `${p.startsOn ? formatDay(p.startsOn) : "Now"} – ${p.endsOn ? formatDay(p.endsOn) : "no end"}`
                      : "No end date"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {p.redemptionCount}
                    {p.maxRedemptions != null ? ` of ${p.maxRedemptions}` : ""}
                    {p.reserved > 0 ? (
                      <span className="block text-xs text-muted-foreground">
                        {p.reserved} in checkout
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {creating && data ? (
        <PromotionFormDialog
          promotion={null}
          data={data}
          onClose={() => setCreating(false)}
          onSaved={async (code) => {
            setCreating(false);
            toast.success(`${code} saved.`);
            await cache.invalidateQueries({ queryKey: ["platform", "promotions"] });
            void navigate({ to: "/platform/promotions/$code", params: { code } });
          }}
        />
      ) : null}
    </ListWorkspace>
  );
}
