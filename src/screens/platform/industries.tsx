import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, ListSkeleton } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Pill } from "@/components/platform/admin-ui";
import { IndustryFormDialog } from "@/components/platform/catalogue/IndustryFormDialog";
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
  industryStatusBadge,
  industryStatusLabels,
  industryStatuses,
  type IndustryStatus,
} from "@/lib/platform/product-catalogue";
import { getProductCatalogue } from "@/lib/platform/product-catalogue.functions";
import { formatDay } from "@/lib/platform/subscription-format";
import { cn } from "@/lib/utils";

/** Industry packages: who uses them, what they exclude, and whether their rules are consistent. */
export function PlatformIndustriesScreen() {
  const load = useServerFn(getProductCatalogue);
  const cache = useQueryClient();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ["platform", "product-catalogue"],
    queryFn: () => load(),
    retry: false,
  });
  const [status, setStatus] = useState<IndustryStatus | "all">("all");
  const [term, setTerm] = useState("");
  const [creating, setCreating] = useState(false);

  const rows = useMemo(() => {
    const text = term.trim().toLowerCase();
    return (query.data?.industries ?? []).filter(
      (i) =>
        (status === "all" || i.status === status) &&
        (!text || i.name.toLowerCase().includes(text) || i.code.includes(text)),
    );
  }, [query.data, status, term]);

  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not load industries" />;
  }
  const data = query.data;
  const counts = Object.fromEntries(
    industryStatuses.map((s) => [s, (data?.industries ?? []).filter((i) => i.status === s).length]),
  ) as Record<IndustryStatus, number>;

  return (
    <ListWorkspace
      title="Industries"
      description="Industry packages decide which features a business can use. A plan can only grant features its industry allows."
      actions={
        data?.canManage ? (
          <Button type="button" size="sm" className="gap-2" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> New industry
          </Button>
        ) : undefined
      }
      subnav={
        <div
          role="group"
          aria-label="Industry status"
          className="flex gap-1 overflow-x-auto border-b"
        >
          {(["all", ...industryStatuses] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={status === item}
              onClick={() => setStatus(item)}
              className={cn(
                "-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                status === item
                  ? "border-primary font-semibold text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {item === "all" ? "All" : industryStatusLabels[item]}
              <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
                {data ? (item === "all" ? data.industries.length : counts[item]) : "–"}
              </span>
            </button>
          ))}
        </div>
      }
      toolbar={
        <label className="relative block max-w-sm">
          <span className="sr-only">Search industries</span>
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search by name or code"
            className="h-9 pl-8"
          />
        </label>
      }
    >
      {!data ? (
        <ListSkeleton rows={6} columns={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No industries match"
          description="Try another status or search."
          actionLabel="Show all"
          onActionClick={() => {
            setStatus("all");
            setTerm("");
          }}
        />
      ) : (
        <TableCard>
          <Table aria-label="Industries">
            <TableHeader>
              <TableRow>
                <TableHead>Industry</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Businesses</TableHead>
                <TableHead className="text-right">Active subscriptions</TableHead>
                <TableHead>Feature package</TableHead>
                <TableHead>Last change</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((industry) => {
                const excluded = industry.rules.filter((r) => !r.eligible).length;
                return (
                  <TableRow key={industry.code}>
                    <TableCell className="min-w-48">
                      <Link
                        to="/platform/industries/$code"
                        params={{ code: industry.code }}
                        className="font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {industry.name}
                      </Link>
                      <span className="block font-mono text-xs text-muted-foreground">
                        {industry.code}
                      </span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={industryStatusBadge[industry.status]}
                        label={industryStatusLabels[industry.status]}
                      />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{industry.customers}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {industry.activeSubscriptions}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Pill>
                          {excluded === 0 ? "Every feature eligible" : `${excluded} excluded`}
                        </Pill>
                        {industry.dependencyIssues.length > 0 ? (
                          <Pill tone="danger">
                            {industry.dependencyIssues.length} dependency issue
                            {industry.dependencyIssues.length === 1 ? "" : "s"}
                          </Pill>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatDay(industry.updatedAt)}
                      {industry.updatedBy ? (
                        <span className="block text-xs">{industry.updatedBy}</span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {creating ? (
        <IndustryFormDialog
          industry={null}
          onClose={() => setCreating(false)}
          onSaved={async (code) => {
            setCreating(false);
            toast.success("Industry created.");
            await cache.invalidateQueries({ queryKey: ["platform", "product-catalogue"] });
            void navigate({ to: "/platform/industries/$code", params: { code } });
          }}
        />
      ) : null}
    </ListWorkspace>
  );
}
