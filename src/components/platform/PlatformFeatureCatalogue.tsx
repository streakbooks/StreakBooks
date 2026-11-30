import { useMemo, useState, lazy, Suspense } from "react";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  Search,
  Blocks,
  SlidersHorizontal,
  ArrowUpRight,
  ShieldAlert,
  Sparkles,
  Gauge,
  Layers3,
} from "lucide-react";
import { FEATURE_REGISTRY, FEATURE_DEPENDENCIES } from "@/lib/platform/feature-registry";
import { dependencyIssues } from "@/lib/platform/entitlements";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LoadingState } from "@/components/common/states";

const categoryLabels: Record<string, string> = {
  all: "All features",
  module: "Modules",
  limit: "Usage limits",
  add_on: "Add-ons",
  platform: "Platform",
};

const moduleLabels: Record<string, string> = {
  accounting: "Accounting",
  sales: "Sales",
  purchases: "Purchases",
  banking: "Banking",
  documents: "Documents",
  projects: "Projects",
  budgets: "Budgets",
  fixed_assets: "Fixed assets",
  payroll: "Payroll",
  reporting: "Reporting",
  expenses: "Expenses",
};

// Editors load on demand: staff who only browse the catalogue never download them, and their
// dependencies stay out of the client bootstrap budget (scripts/check-client-bundle.mjs).
const PlatformPlanFeatures = lazy(() =>
  import("./PlatformPlanFeatures").then((m) => ({ default: m.PlatformPlanFeatures })),
);
const PlatformFeatureRollouts = lazy(() =>
  import("./PlatformFeatureRollouts").then((m) => ({ default: m.PlatformFeatureRollouts })),
);

/**
 * Platform → Feature management. Tabs are shown by permission for navigation only; every read
 * and write is authorised again by the database.
 */
export function PlatformFeatureCatalogue({ permissions }: { permissions: readonly string[] }) {
  const canPlans = permissions.includes("billing.view");
  const canRollouts = permissions.includes("features.view");
  if (!canPlans && !canRollouts) return <FeatureCatalogueBrowser />;
  return (
    <Tabs defaultValue="catalogue" className="space-y-5">
      <TabsList aria-label="Feature management">
        <TabsTrigger value="catalogue">Catalogue</TabsTrigger>
        {canPlans ? <TabsTrigger value="plans">Plan features</TabsTrigger> : null}
        {canRollouts ? <TabsTrigger value="rollouts">Rollouts</TabsTrigger> : null}
      </TabsList>
      <TabsContent value="catalogue">
        <FeatureCatalogueBrowser />
      </TabsContent>
      {canPlans ? (
        <TabsContent value="plans">
          <Suspense fallback={<LoadingState rows={6} />}>
            <PlatformPlanFeatures />
          </Suspense>
        </TabsContent>
      ) : null}
      {canRollouts ? (
        <TabsContent value="rollouts">
          <Suspense fallback={<LoadingState rows={6} />}>
            <PlatformFeatureRollouts />
          </Suspense>
        </TabsContent>
      ) : null}
    </Tabs>
  );
}

function FeatureCatalogueBrowser() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [module, setModule] = useState("all");
  const [showComingSoon, setShowComingSoon] = useState(true);

  const filtered = useMemo(
    () =>
      FEATURE_REGISTRY.filter((feature) => {
        const text =
          `${feature.name} ${feature.key} ${feature.description} ${feature.module}`.toLowerCase();
        return (
          text.includes(search.trim().toLowerCase()) &&
          (category === "all" || feature.category === category) &&
          (module === "all" || feature.module === module) &&
          (showComingSoon || !feature.comingSoon)
        );
      }),
    [search, category, module, showComingSoon],
  );

  const groups = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const item of filtered) map.set(item.module, [...(map.get(item.module) ?? []), item]);
    return [...map.entries()].sort(([a], [b]) =>
      (moduleLabels[a] ?? a).localeCompare(moduleLabels[b] ?? b),
    );
  }, [filtered]);

  const issues = dependencyIssues(
    FEATURE_REGISTRY.filter((f) => f.defaultEnabled).map((f) => f.key),
    FEATURE_DEPENDENCIES,
  );

  const liveCount = FEATURE_REGISTRY.filter((f) => f.status === "live" && !f.comingSoon).length;
  const upcomingCount = FEATURE_REGISTRY.filter((f) => f.comingSoon).length;
  const meteredCount = FEATURE_REGISTRY.filter((f) => f.metering !== "none").length;

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl border bg-card p-6 shadow-sm md:p-8">
        <div className="pointer-events-none absolute -right-16 -top-24 size-72 rounded-full bg-primary/[0.07] blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border bg-background px-3 py-1 text-xs font-medium text-muted-foreground">
              <Blocks className="size-3.5 text-primary" /> Product configuration
            </div>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight md:text-3xl">
              Feature catalogue
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              The central register of commercial capabilities and usage dimensions. Use stable
              feature keys in entitlement rules; display names can evolve independently.
            </p>
          </div>
          <Button asChild className="gap-2">
            <Link to="/platform/billing">
              Manage plans and pricing <ArrowUpRight className="size-4" />
            </Link>
          </Button>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={Blocks}
          label="Registered features"
          value={FEATURE_REGISTRY.length}
          detail="Feature keys in source catalogue"
        />
        <Metric
          icon={Sparkles}
          label="Currently implemented"
          value={liveCount}
          detail="Not marked as coming soon"
        />
        <Metric
          icon={Gauge}
          label="Metered dimensions"
          value={meteredCount}
          detail="Usage or capacity based"
        />
        <Metric
          icon={Layers3}
          label="Coming soon"
          value={upcomingCount}
          detail="Not ready for customer sale"
        />
      </div>

      <section className="rounded-2xl border bg-card p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold">Browse capabilities</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Search by name, feature key, description or module.
            </p>
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {filtered.length} of {FEATURE_REGISTRY.length} features
          </span>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(220px,1fr)_180px_180px_auto]">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search features…"
              className="pl-9"
              aria-label="Search features"
            />
          </div>
          <select
            className="h-10 rounded-md border bg-background px-3 text-sm"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter by category"
          >
            {/* lookup-fixed-enum: Short schema or presentation enumeration, not selectable business records. */}
            {Object.entries(categoryLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <select
            className="h-10 rounded-md border bg-background px-3 text-sm"
            value={module}
            onChange={(e) => setModule(e.target.value)}
            aria-label="Filter by module"
          >
            <option value="all">All modules</option>
            {/* lookup-fixed-enum: Short schema or presentation enumeration, not selectable business records. */}
            {Object.entries(moduleLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <label className="flex h-10 items-center gap-2 rounded-md border px-3 text-sm">
            <input
              type="checkbox"
              checked={showComingSoon}
              onChange={(e) => setShowComingSoon(e.target.checked)}
            />
            Include upcoming
          </label>
        </div>
      </section>

      {groups.length === 0 ? (
        <div className="rounded-xl border bg-card p-12 text-center">
          <Search className="mx-auto size-7 text-muted-foreground" />
          <p className="mt-3 font-medium">No matching features</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Try another search or clear one of the filters.
          </p>
        </div>
      ) : (
        groups.map(([key, items]) => (
          <section key={key} className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-semibold">{moduleLabels[key] ?? key}</h2>
                <p className="text-xs text-muted-foreground">{items.length} catalogue entries</p>
              </div>
              <span className="rounded-full border bg-card px-2.5 py-1 text-xs text-muted-foreground">
                {key}
              </span>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {items.map((feature) => {
                const deps = FEATURE_DEPENDENCIES.find((d) => d.featureKey === feature.key);
                const isReady = feature.status === "live" && !feature.comingSoon;
                return (
                  <article
                    key={feature.key}
                    className="group rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-semibold">{feature.name}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {feature.description}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-semibold ${isReady ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}
                      >
                        {feature.comingSoon
                          ? "Coming soon"
                          : feature.status === "live"
                            ? "Registered"
                            : "Hidden"}
                      </span>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      <Tag>{categoryLabels[feature.category] ?? feature.category}</Tag>
                      <Tag>
                        {feature.metering === "none"
                          ? "No metering"
                          : `Metered · ${feature.metering}`}
                      </Tag>
                      {feature.costTag ? <Tag>Cost: {feature.costTag}</Tag> : null}
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t pt-3">
                      <code
                        className="truncate text-[11px] text-muted-foreground"
                        title={feature.key}
                      >
                        {feature.key}
                      </code>
                      <span className="text-xs text-muted-foreground">
                        {feature.defaultEnabled ? "Default on" : "Opt-in"}
                      </span>
                    </div>
                    {deps &&
                    (deps.requires.length > 0 ||
                      deps.conflicts.length > 0 ||
                      deps.optional.length > 0) ? (
                      <p className="mt-2 text-[11px] text-muted-foreground">
                        {deps.requires.length ? `Requires: ${deps.requires.join(", ")}. ` : ""}
                        {deps.optional.length ? `Optional: ${deps.optional.join(", ")}. ` : ""}
                        {deps.conflicts.length ? `Conflicts: ${deps.conflicts.join(", ")}.` : ""}
                      </p>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </section>
        ))
      )}

      <section className="rounded-xl border bg-muted/30 p-4 md:p-5">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold">Entitlement and rollout safety</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              This catalogue is the product registry, not a customer entitlement editor. Global kill
              switches are approval-gated and must be managed through the platform approval
              workflow; plan inclusion and customer overrides remain separate. A feature marked
              Coming soon must not be sold as available.
            </p>
            {issues.length ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                The default-on feature set contains {issues.length} dependency issue(s); review
                before changing plan allocations.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2 pt-2">
              <Button variant="outline" size="sm" asChild>
                <Link to="/platform" search={{ section: "approvals" }}>
                  Review approvals
                </Link>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link to="/platform/billing">Open plan and price book</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: typeof Blocks;
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <Icon className="size-4 text-muted-foreground" />
      </div>
      <strong className="mt-2 block text-2xl tracking-tight tabular-nums">{value}</strong>
      <p className="mt-1 text-[11px] text-muted-foreground">{detail}</p>
    </div>
  );
}
function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-md bg-muted px-2 py-1 text-[10px] font-medium text-muted-foreground">
      {children}
    </span>
  );
}
