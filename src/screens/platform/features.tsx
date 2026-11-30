import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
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
import { describeRollout } from "@/lib/platform/feature-admin";
import { getPlanFeatureMatrix, listFeatureRollouts } from "@/lib/platform/feature-admin.functions";
import { getPlatformContext } from "@/lib/platform/platform.functions";
import {
  availabilityLabels,
  featureRelations,
  planInclusion,
  type FeatureListSearch,
} from "@/lib/platform/product-catalogue";
import { getProductCatalogue } from "@/lib/platform/product-catalogue.functions";

const selectClass =
  "h-9 rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The central feature catalogue: every sellable capability with its dependencies, the plans that
 * include it, the industries that exclude it and its global rollout state.
 */
export function PlatformFeaturesScreen({
  search,
  onSearch,
}: {
  search: FeatureListSearch;
  onSearch: (next: FeatureListSearch) => void;
}) {
  const loadContext = useServerFn(getPlatformContext);
  const loadFeatures = useServerFn(listFeatureRollouts);
  const loadCatalogue = useServerFn(getProductCatalogue);
  const loadMatrix = useServerFn(getPlanFeatureMatrix);
  const context = useQuery({
    queryKey: ["platform", "context"],
    queryFn: () => loadContext(),
    staleTime: 30000,
    retry: false,
  });
  const canPlans = context.data?.permissions.includes("billing.view") ?? false;
  const features = useQuery({
    queryKey: ["platform", "feature-rollouts", null],
    queryFn: () => loadFeatures({ data: { featureKey: null } }),
    retry: false,
  });
  const catalogue = useQuery({
    queryKey: ["platform", "product-catalogue"],
    queryFn: () => loadCatalogue(),
    retry: false,
  });
  const matrix = useQuery({
    queryKey: ["platform", "plan-feature-matrix", null],
    queryFn: () => loadMatrix({ data: { planCode: null } }),
    enabled: canPlans,
    retry: false,
  });
  const [term, setTerm] = useState(search.q ?? "");
  useEffect(() => setTerm(search.q ?? ""), [search.q]);

  const modules = useMemo(
    () => [...new Set((features.data?.features ?? []).map((f) => f.module))].sort(),
    [features.data],
  );
  const rows = useMemo(() => {
    const text = (search.q ?? "").toLowerCase();
    return (features.data?.features ?? [])
      .filter(
        (f) =>
          (!search.module || f.module === search.module) &&
          (!search.availability || f.availability === search.availability) &&
          (!text || f.label.toLowerCase().includes(text) || f.key.includes(text)),
      )
      .sort((a, b) => a.module.localeCompare(b.module) || a.label.localeCompare(b.label));
  }, [features.data, search]);

  const queries = [features, catalogue];
  if (features.isError || catalogue.isError) {
    return <QueryErrorState queries={queries} title="Could not load the feature catalogue" />;
  }
  const loaded =
    features.data && catalogue.data ? { features: features.data, catalogue: catalogue.data } : null;
  const filtersActive = !!(search.q || search.module || search.availability);
  const activePlans = matrix.data?.plans.filter((p) => p.isActive && p.isPublic).length ?? 0;

  return (
    <ListWorkspace
      title="Feature catalogue"
      description="Every capability StreakBooks sells. Open a feature to see its dependencies, plans, industries, rollout and history."
      toolbar={
        <div className="flex flex-wrap items-end gap-2">
          <form
            role="search"
            className="flex min-w-0 flex-1 basis-64 items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              onSearch({ ...search, q: term.trim() || undefined });
            }}
          >
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search features</span>
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={term}
                maxLength={120}
                onChange={(event) => setTerm(event.target.value)}
                placeholder="Feature name or key"
                className="h-9 pl-8"
              />
            </label>
            <Button type="submit" size="sm" variant="secondary">
              Search
            </Button>
          </form>
          <label className="text-xs text-muted-foreground">
            <span className="mb-1 block">Module</span>
            <select
              className={selectClass}
              value={search.module ?? ""}
              onChange={(event) => onSearch({ ...search, module: event.target.value || undefined })}
            >
              <option value="">All modules</option>
              {/* lookup-fixed-enum: Modules present in the feature catalogue. */}
              {modules.map((module) => (
                <option key={module} value={module}>
                  {module.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted-foreground">
            <span className="mb-1 block">Availability</span>
            <select
              className={selectClass}
              value={search.availability ?? ""}
              onChange={(event) =>
                onSearch({ ...search, availability: event.target.value || undefined })
              }
            >
              <option value="">Any availability</option>
              <option value="available">Available</option>
              <option value="coming_soon">Coming soon</option>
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
                onSearch({});
              }}
            >
              <X className="size-4" aria-hidden /> Clear filters
            </Button>
          ) : null}
        </div>
      }
    >
      {!loaded ? (
        <ListSkeleton rows={8} columns={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No features match these filters"
          description="Try a different search or clear the filters."
          actionLabel="Clear filters"
          onActionClick={() => {
            setTerm("");
            onSearch({});
          }}
        />
      ) : (
        <div className="space-y-2">
          <TableCard>
            <Table aria-label="Features">
              <TableHeader>
                <TableRow>
                  <TableHead>Feature</TableHead>
                  <TableHead>Module</TableHead>
                  <TableHead>Availability</TableHead>
                  <TableHead>Dependencies</TableHead>
                  <TableHead>Public plans</TableHead>
                  <TableHead>Industries excluding</TableHead>
                  <TableHead>Global rollout</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((feature) => {
                  const relations = featureRelations(feature.key, loaded.catalogue.dependencies);
                  const excluding = loaded.catalogue.industries.filter((i) =>
                    i.rules.some((r) => r.featureKey === feature.key && !r.eligible),
                  ).length;
                  const plans = matrix.data
                    ? planInclusion(matrix.data, feature.key).filter(
                        (p) => p.isPublic && p.included,
                      ).length
                    : null;
                  return (
                    <TableRow key={feature.key}>
                      <TableCell className="min-w-48">
                        <Link
                          to="/platform/features/$featureKey"
                          params={{ featureKey: feature.key }}
                          className="font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {feature.label}
                        </Link>
                        <span className="block font-mono text-xs text-muted-foreground">
                          {feature.key}
                        </span>
                      </TableCell>
                      <TableCell className="capitalize">
                        {feature.module.replaceAll("_", " ")}
                      </TableCell>
                      <TableCell>
                        <Pill>
                          {availabilityLabels[feature.availability] ?? feature.availability}
                        </Pill>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {relations.requires.length === 0 && relations.requiredBy.length === 0
                          ? "—"
                          : `${relations.requires.length} required · ${relations.requiredBy.length} dependent`}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {plans == null ? "—" : `${plans} of ${activePlans}`}
                      </TableCell>
                      <TableCell className="tabular-nums">{excluding || "—"}</TableCell>
                      <TableCell>
                        {feature.killSwitch ? (
                          <Pill tone="danger">Kill switch on</Pill>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {describeRollout(feature.current)}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableCard>
          <p role="status" className="text-sm text-muted-foreground">
            {rows.length} of {loaded.features.features.length} features
            {canPlans ? "" : " · Plan columns need billing access"}
          </p>
        </div>
      )}
    </ListWorkspace>
  );
}
