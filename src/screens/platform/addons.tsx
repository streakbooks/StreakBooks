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
import { Pill } from "@/components/platform/admin-ui";
import { AddonFormDialog } from "@/components/platform/catalogue/AddonFormDialog";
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
  addonStatusBadge,
  addonStatusLabels,
  addonStatuses,
  describeAddonEffect,
  type AddonListSearch,
  type AddonStatus,
} from "@/lib/platform/addons";
import { getAddonCatalogue } from "@/lib/platform/addons.functions";
import { formatMoney } from "@/lib/platform/subscription-format";

/** Every add-on: what it costs, what it unlocks, who can have it and how many businesses do. */
export function PlatformAddonsScreen({
  search,
  onSearch,
}: {
  search: AddonListSearch;
  onSearch: (next: AddonListSearch) => void;
}) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const load = useServerFn(getAddonCatalogue);
  const catalogue = useQuery({
    queryKey: ["platform", "addon-catalogue"],
    queryFn: () => load(),
    retry: false,
  });
  const [term, setTerm] = useState(search.q ?? "");
  useEffect(() => setTerm(search.q ?? ""), [search.q]);
  const [creating, setCreating] = useState(false);

  const addons = useMemo(() => catalogue.data?.addons ?? [], [catalogue.data]);
  const labels = useMemo(
    () => new Map((catalogue.data?.features ?? []).map((f) => [f.key, f.label])),
    [catalogue.data],
  );
  const rows = useMemo(() => {
    const text = (search.q ?? "").toLowerCase();
    return addons.filter(
      (a) =>
        (!search.status || a.status === search.status) &&
        (!text || a.name.toLowerCase().includes(text) || a.code.includes(text)),
    );
  }, [addons, search]);

  if (catalogue.isError) {
    return <QueryErrorState queries={[catalogue]} title="Could not load add-ons" />;
  }
  const data = catalogue.data;
  const planName = (code: string) => data?.plans.find((p) => p.code === code)?.name ?? code;

  return (
    <ListWorkspace
      title="Add-ons"
      description="Extras a business can have on top of its plan. An add-on changes access only while it is assigned to a business; plan, industry and kill-switch rules still apply."
      actions={
        data?.canManage ? (
          <Button type="button" size="sm" className="gap-2" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> New add-on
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
              <span className="sr-only">Search add-ons</span>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={term}
                maxLength={80}
                onChange={(event) => setTerm(event.target.value)}
                placeholder="Add-on name or code"
                className="h-9 pl-8"
              />
            </label>
            <Button type="submit" size="sm" variant="secondary">
              Search
            </Button>
          </form>
          <div role="group" aria-label="Add-on status" className="flex flex-wrap gap-1">
            {([undefined, ...addonStatuses] as (AddonStatus | undefined)[]).map((status) => (
              <Button
                key={status ?? "all"}
                type="button"
                size="sm"
                variant={search.status === status ? "default" : "ghost"}
                aria-pressed={search.status === status}
                onClick={() => onSearch({ ...search, status })}
              >
                {status ? addonStatusLabels[status] : "All"}
                <span className="ml-1 tabular-nums opacity-70">
                  {data
                    ? status
                      ? addons.filter((a) => a.status === status).length
                      : addons.length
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
          title={addons.length === 0 ? "No add-ons yet" : "No add-ons match"}
          description={
            addons.length === 0
              ? "Create an add-on to sell extra features or higher limits on top of a plan."
              : "Try a different search or status."
          }
          {...(addons.length > 0
            ? {
                actionLabel: "Show all add-ons",
                onActionClick: () => {
                  setTerm("");
                  onSearch({});
                },
              }
            : {})}
        />
      ) : (
        <TableCard>
          <Table aria-label="Add-ons">
            <TableHeader>
              <TableRow>
                <TableHead>Add-on</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Monthly</TableHead>
                <TableHead>What it does</TableHead>
                <TableHead>Available on</TableHead>
                <TableHead className="text-right">Businesses</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((addon) => {
                const effects = describeAddonEffect(addon.features, labels, addon.unitLabel);
                return (
                  <TableRow key={addon.code}>
                    <TableCell className="min-w-48">
                      <Link
                        to="/platform/addons/$addonCode"
                        params={{ addonCode: addon.code }}
                        className="font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {addon.name}
                      </Link>
                      <span className="block font-mono text-xs text-muted-foreground">
                        {addon.code}
                      </span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={addonStatusBadge[addon.status]}
                        label={addonStatusLabels[addon.status]}
                      />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(addon.monthlyAmountMinor, addon.currency)}
                      <span className="block text-xs text-muted-foreground">
                        per {addon.unitLabel}
                      </span>
                    </TableCell>
                    <TableCell className="min-w-56">
                      {effects.length === 0 ? (
                        <Pill tone="warning">Unlocks nothing yet</Pill>
                      ) : (
                        <ul className="text-sm">
                          {effects.map((e) => (
                            <li key={e}>{e}</li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                    <TableCell className="min-w-40 text-sm">
                      {addon.compatiblePlans.length === 0
                        ? "Every plan"
                        : addon.compatiblePlans.map(planName).join(", ")}
                      {addon.eligibleIndustries.length > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          {addon.eligibleIndustries.length} industr
                          {addon.eligibleIndustries.length === 1 ? "y" : "ies"} only
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {addon.activeAssignments}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {creating && data ? (
        <AddonFormDialog
          addon={null}
          catalogue={data}
          onClose={() => setCreating(false)}
          onSaved={async (code) => {
            setCreating(false);
            toast.success("Add-on created.");
            await cache.invalidateQueries({ queryKey: ["platform", "addon-catalogue"] });
            void navigate({ to: "/platform/addons/$addonCode", params: { addonCode: code } });
          }}
        />
      ) : null}
    </ListWorkspace>
  );
}
