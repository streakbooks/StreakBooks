import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Fact, FactGrid, Panel, Pill, RecordTabs } from "@/components/platform/admin-ui";
import { PlanFeatureEditor } from "@/components/platform/catalogue/PlanFeatureEditor";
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
import { RecordWorkspace } from "@/components/workspace/RecordWorkspace";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { draftCountryPrices, savePriceInput } from "@/lib/billing/country-pricing.functions";
import {
  publishPlanVersion,
  rollbackPlanVersion,
} from "@/lib/billing/platform-mutations.functions";
import { recordTabClass } from "@/lib/platform/admin-ui-classes";
import { getPlanFeatureMatrix } from "@/lib/platform/feature-admin.functions";
import { getPlatformContext } from "@/lib/platform/platform.functions";
import {
  basePrice,
  featureDelta,
  includedFeatures,
  industryFit,
  liveVersion,
  openDraft,
  parseMajorToMinor,
  saleStatus,
  saleStatusBadge,
  saleStatusLabels,
  totalSubscribers,
  versionIssues,
  type CataloguePlan,
  type PlanTab,
  type PlanVersionSummary,
} from "@/lib/platform/plan-catalogue";
import { getPlanCatalogue } from "@/lib/platform/plan-catalogue.functions";
import { industryStatusLabels } from "@/lib/platform/product-catalogue";
import { getProductCatalogue } from "@/lib/platform/product-catalogue.functions";
import { formatDay, formatInstant, formatMoney } from "@/lib/platform/subscription-format";
import { statusLabel, type SubscriptionStatus } from "@/lib/platform/subscriptions";

const tabLabels: Record<PlanTab, string> = {
  overview: "Overview",
  pricing: "Pricing",
  features: "Features",
  industries: "Industries",
  versions: "Versions and history",
};
const versionStatusLabels: Record<string, string> = {
  draft: "Draft",
  review: "In review",
  published: "Live",
  archived: "Archived",
};
const versionBadge: Record<string, string> = {
  draft: "draft",
  review: "awaiting_approval",
  published: "active",
  archived: "archived",
};
const actionLabels: Record<string, string> = {
  "plan.created": "Plan created",
  "plan.updated": "Plan settings changed",
  "plan.limits_drafted": "Feature draft created",
  "plan.limits_updated": "Draft features changed",
  "price.publish": "Version published",
  "price.rollback": "Rolled back to previous version",
  "price.draft": "Price draft created",
  "pricing.input_set": "Price input changed",
  "pricing.country_prices_drafted": "Country prices drafted",
};

type Pending =
  | { kind: "publish"; version: PlanVersionSummary }
  | { kind: "rollback" }
  | { kind: "price"; interval: "month" | "year" }
  | { kind: "generate" };

function pricesText(version: PlanVersionSummary): string {
  const month = basePrice(version, "month");
  const year = basePrice(version, "year");
  const parts = [
    month ? `${formatMoney(month.amountMinor, month.currency)}/mo` : null,
    year ? `${formatMoney(year.amountMinor, year.currency)}/yr` : null,
  ].filter(Boolean);
  const countries = new Set(version.prices.filter((p) => p.country).map((p) => p.country)).size;
  return `${parts.join(" · ") || "No base price"}${countries ? ` · ${countries} countr${countries === 1 ? "y" : "ies"}` : ""}`;
}

export function PlatformPlanDetailScreen({ planCode, tab }: { planCode: string; tab: PlanTab }) {
  const cache = useQueryClient();
  const loadContext = useServerFn(getPlatformContext);
  const loadCatalogue = useServerFn(getPlanCatalogue);
  const loadMatrix = useServerFn(getPlanFeatureMatrix);
  const loadProducts = useServerFn(getProductCatalogue);
  const publish = useServerFn(publishPlanVersion);
  const rollback = useServerFn(rollbackPlanVersion);
  const setInput = useServerFn(savePriceInput);
  const generate = useServerFn(draftCountryPrices);
  const context = useQuery({
    queryKey: ["platform", "context"],
    queryFn: () => loadContext(),
    staleTime: 30000,
    retry: false,
  });
  const catalogue = useQuery({
    queryKey: ["platform", "plan-catalogue"],
    queryFn: () => loadCatalogue(),
    retry: false,
  });
  const matrix = useQuery({
    queryKey: ["platform", "plan-feature-matrix", null],
    queryFn: () => loadMatrix({ data: { planCode: null } }),
    retry: false,
  });
  const canIndustries = context.data?.permissions.includes("features.view") ?? false;
  const products = useQuery({
    queryKey: ["platform", "product-catalogue"],
    queryFn: () => loadProducts(),
    enabled: canIndustries && tab === "industries",
    retry: false,
  });
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  if (catalogue.isError || matrix.isError) {
    return <QueryErrorState queries={[catalogue, matrix]} title="Could not load this plan" />;
  }
  const catalogueData = catalogue.data;
  const matrixData = matrix.data;
  if (!catalogueData || !matrixData) return <LoadingState rows={6} />;
  const plan = catalogueData.plans.find((p) => p.code === planCode);
  if (!plan) {
    return (
      <EmptyState
        title="Plan not found"
        description="Return to Plans and choose a plan."
        action={
          <Button asChild size="sm" variant="outline">
            <Link to="/platform/plans">Back to plans</Link>
          </Button>
        }
      />
    );
  }
  const current: CataloguePlan = plan;
  const live = liveVersion(current);
  const draft = openDraft(current);
  const status = saleStatus(current);
  const legacy = current.pricingSource === "legacy";
  const manage = catalogueData.canManage && !legacy;
  const versionLimits = (id: string | undefined) =>
    matrixData.plans.find((p) => p.code === current.code)?.versions.find((v) => v.id === id)
      ?.limits ?? {};
  const liveIncluded = includedFeatures(versionLimits(live?.id ?? draft?.id), matrixData.features);
  const history = catalogueData.history.filter((h) => h.planCode === current.code);
  const archived = current.versions.find((v) => v.status === "archived");
  const labelOf = (key: string) => matrixData.features.find((f) => f.key === key)?.label ?? key;

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["platform", "plan-catalogue"] }),
      cache.invalidateQueries({ queryKey: ["platform", "plan-feature-matrix"] }),
    ]);
  }

  function open(next: Pending) {
    setDialogError(null);
    setReason("");
    setAmount(
      next.kind === "price"
        ? (() => {
            const input = current.priceInputs.find(
              (i) => i.country === null && i.interval === next.interval,
            );
            return input ? (input.amountMinor / 100).toFixed(2) : "";
          })()
        : "",
    );
    setPending(next);
  }

  async function confirm() {
    if (!pending) return;
    if (reason.trim().length < 3) {
      setDialogError("Enter a reason of at least 3 characters.");
      return;
    }
    setBusy(true);
    setDialogError(null);
    try {
      if (pending.kind === "publish") {
        await publish({ data: { versionId: pending.version.id, reason: reason.trim() } });
        toast.success(`v${pending.version.versionNo} is live for new subscribers.`);
      } else if (pending.kind === "rollback") {
        await rollback({ data: { planCode: current.code, reason: reason.trim() } });
        toast.success("The previous version is live again for new subscribers.");
      } else if (pending.kind === "price") {
        const minor = amount.trim() === "" ? null : parseMajorToMinor(amount);
        if (amount.trim() !== "" && (minor == null || minor < 1)) {
          setDialogError("Enter a price such as 29 or 29.50, or leave it empty to remove it.");
          setBusy(false);
          return;
        }
        if (minor == null && pending.interval === "month") {
          setDialogError("The monthly base price is required.");
          setBusy(false);
          return;
        }
        await setInput({
          data: {
            planCode: current.code,
            interval: pending.interval,
            country: null,
            currency: "USD",
            amountMinor: minor,
            reason: reason.trim(),
          },
        });
        toast.success("Base price saved. Generate draft prices to use it in a new version.");
      } else {
        await generate({ data: { planCode: current.code, reason: reason.trim() } });
        toast.success("Draft prices created. Review and publish them under Versions.");
      }
      setPending(null);
      await refresh();
    } catch (failure) {
      setDialogError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  const publishBlocker = (version: PlanVersionSummary): string | null => {
    if (!catalogueData.isOwner) return "Only a platform owner can publish.";
    if (version.createdBy && version.createdBy === catalogueData.me)
      return "Another platform owner must publish a version you drafted.";
    if (versionIssues(versionLimits(version.id), matrixData).length > 0)
      return "Fix the dependency problems on the Features tab first.";
    if (!basePrice(version, "month")) return "Add a monthly USD base price first.";
    return null;
  };

  return (
    <RecordWorkspace
      title={current.name}
      breadcrumbs={[{ label: "Plans", to: "/platform/plans" }, { label: current.name }]}
      {...(current.summary ? { description: current.summary } : {})}
      meta={
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={saleStatusBadge[status]} label={saleStatusLabels[status]} />
          {draft ? (
            <Pill tone="warning">
              {draft.status === "review" ? "In review" : "Draft"} v{draft.versionNo}
            </Pill>
          ) : null}
        </span>
      }
      actions={
        manage ? (
          <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(true)}>
            Edit plan
          </Button>
        ) : undefined
      }
      related={
        <FactGrid>
          <Fact label="Monthly price (USD)">
            {(() => {
              const p = basePrice(live ?? draft, "month");
              return p ? formatMoney(p.amountMinor, p.currency) : "—";
            })()}
          </Fact>
          <Fact label="Yearly price (USD)">
            {(() => {
              const p = basePrice(live ?? draft, "year");
              return p ? formatMoney(p.amountMinor, p.currency) : "—";
            })()}
          </Fact>
          <Fact label="Trial">
            {current.trialEnabled ? `${current.trialDays} days` : "No trial"}
          </Fact>
          <Fact label="Subscribers">{totalSubscribers(current)}</Fact>
        </FactGrid>
      }
    >
      {legacy ? (
        <p className="rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground">
          This is a legacy plan. It stays visible for existing subscribers and is not edited in the
          price book.
        </p>
      ) : null}

      <RecordTabs label="Plan sections">
        {(Object.keys(tabLabels) as PlanTab[]).map((item) => (
          <Link
            key={item}
            to="/platform/plans/$planCode"
            params={{ planCode: current.code }}
            search={{ tab: item === "overview" ? undefined : item }}
            aria-current={tab === item ? "page" : undefined}
            className={recordTabClass(tab === item)}
          >
            {tabLabels[item]}
          </Link>
        ))}
      </RecordTabs>

      {tab === "overview" ? (
        <div className="grid gap-6">
          <Panel title="Catalogue">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Fact label="Code">
                <span className="font-mono text-xs">{current.code}</span>
              </Fact>
              <Fact label="Audience">{current.audience || "—"}</Fact>
              <Fact label="Tier rank">{current.rank}</Fact>
              <Fact label="Sales">
                {!current.isActive
                  ? "Not sold to new customers"
                  : live
                    ? "Available for sale"
                    : "Not on sale until a version is published"}
              </Fact>
              <Fact label="Public price list">{current.isPublic ? "Listed" : "Not listed"}</Fact>
              <Fact label="Live version">
                {live ? `v${live.versionNo} since ${formatDay(live.publishedAt)}` : "None yet"}
              </Fact>
            </dl>
          </Panel>
          <Panel
            title="Subscribers"
            description="Businesses on this plan, by subscription status. Demo companies are excluded."
          >
            {totalSubscribers(current) === 0 ? (
              <p className="text-sm text-muted-foreground">No subscribers yet.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {Object.entries(current.subscribers).map(([s, n]) => (
                  <li key={s}>
                    <Link
                      to="/platform/subscriptions"
                      search={{ plan: current.code, status: s as SubscriptionStatus }}
                      className="inline-flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:border-primary"
                    >
                      <span className="font-semibold tabular-nums">{n}</span> {statusLabel(s)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {draft ? (
            <Panel
              title={`Open ${draft.status === "review" ? "review" : "draft"}: v${draft.versionNo}`}
            >
              <p className="text-sm text-muted-foreground">
                By {draft.createdByName ?? "a staff member"} on {formatDay(draft.createdAt)} ·{" "}
                {pricesText(draft)}. Review and publish it under Versions.
              </p>
            </Panel>
          ) : null}
        </div>
      ) : null}

      {tab === "pricing" ? (
        <div className="grid gap-6">
          <Panel
            title="Live prices"
            description="What new subscribers pay, by country. Existing subscribers keep the price of their version."
          >
            {!live ? (
              <p className="text-sm text-muted-foreground">
                Nothing is live yet. Publish the first version under Versions.
              </p>
            ) : (
              <TableCard>
                <Table aria-label="Live prices">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Country</TableHead>
                      <TableHead>Billing</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead>Source</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {live.prices.map((p) => (
                      <TableRow key={`${p.country ?? "base"}-${p.currency}-${p.interval}`}>
                        <TableCell>
                          {p.country
                            ? (catalogueData.countries.find((c) => c.code === p.country)?.name ??
                              p.country)
                            : "Base (all other countries)"}
                        </TableCell>
                        <TableCell>{p.interval === "year" ? "Yearly" : "Monthly"}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(p.amountMinor, p.currency)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {p.strategy === "FX_CONVERTED"
                            ? "Converted from USD"
                            : p.strategy === "BASE"
                              ? "Base price"
                              : "Fixed country price"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            )}
          </Panel>
          <Panel
            title="Price book inputs"
            description="Prices are built from these inputs and the country rules, then published as a new version. Changes take effect when published; scheduled price changes are not supported yet."
            actions={
              manage ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => open({ kind: "price", interval: "month" })}
                  >
                    Edit monthly base
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => open({ kind: "price", interval: "year" })}
                  >
                    Edit yearly base
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!live}
                    title={
                      live
                        ? undefined
                        : "Publish the first version before generating country prices"
                    }
                    onClick={() => open({ kind: "generate" })}
                  >
                    Generate draft prices
                  </Button>
                </>
              ) : undefined
            }
          >
            {current.priceInputs.length === 0 ? (
              <p className="text-sm text-muted-foreground">No price inputs.</p>
            ) : (
              <TableCard>
                <Table aria-label="Price inputs">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Country</TableHead>
                      <TableHead>Billing</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Updated</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {current.priceInputs.map((i) => (
                      <TableRow key={`${i.country ?? "base"}-${i.interval}`}>
                        <TableCell>{i.country ?? "Base (USD)"}</TableCell>
                        <TableCell>{i.interval === "year" ? "Yearly" : "Monthly"}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(i.amountMinor, i.currency)}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatDay(i.updatedAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableCard>
            )}
            <p className="text-xs text-muted-foreground">
              Country rules, fixed country prices and exchange rates are managed in{" "}
              <Link
                to="/platform/billing"
                search={{ view: "pricing" }}
                className="text-primary hover:underline"
              >
                Country pricing
              </Link>
              .
            </p>
          </Panel>
        </div>
      ) : null}

      {tab === "features" ? (
        legacy ? (
          <p className="text-sm text-muted-foreground">
            Legacy plan features are not managed here.
          </p>
        ) : (
          <PlanFeatureEditor
            plan={current}
            matrix={matrixData}
            canManage={catalogueData.canManage}
          />
        )
      ) : null}

      {tab === "industries" ? (
        !canIndustries ? (
          <p className="text-sm text-muted-foreground">
            Industry eligibility needs feature catalogue access.
          </p>
        ) : products.isError ? (
          <QueryErrorState queries={[products]} title="Could not load industries" />
        ) : !products.data ? (
          <LoadingState rows={4} />
        ) : (
          <Panel
            title="What each industry receives"
            description="Any active industry can buy a plan on sale. Features an industry excludes are removed for its businesses by the entitlement evaluator, whatever the plan includes."
          >
            <TableCard>
              <Table aria-label="Industry fit">
                <TableHeader>
                  <TableRow>
                    <TableHead>Industry</TableHead>
                    <TableHead>Can buy</TableHead>
                    <TableHead className="text-right">Features received</TableHead>
                    <TableHead>Removed by the industry</TableHead>
                    <TableHead>Unavailable modules</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {industryFit(liveIncluded, products.data.industries, matrixData.features).map(
                    (fit) => (
                      <TableRow key={fit.industry.code}>
                        <TableCell>
                          <Link
                            to="/platform/industries/$code"
                            params={{ code: fit.industry.code }}
                            search={{ tab: "features" }}
                            className="hover:text-primary hover:underline"
                          >
                            {fit.industry.name}
                          </Link>
                          <span className="block text-xs text-muted-foreground">
                            {industryStatusLabels[fit.industry.status]}
                          </span>
                        </TableCell>
                        <TableCell>
                          {fit.industry.status === "active" && status === "on_sale"
                            ? "Yes"
                            : fit.industry.status !== "active"
                              ? "Industry not active"
                              : "Plan not on sale"}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {fit.available.length} of {liveIncluded.size}
                        </TableCell>
                        <TableCell className="text-xs">
                          {fit.excluded.length === 0 ? (
                            <span className="text-muted-foreground">Nothing</span>
                          ) : (
                            fit.excluded.map(labelOf).join(", ")
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {fit.unavailableModules.length === 0 ? (
                            <span className="text-muted-foreground">None</span>
                          ) : (
                            <Pill tone="warning">{fit.unavailableModules.join(", ")}</Pill>
                          )}
                        </TableCell>
                      </TableRow>
                    ),
                  )}
                </TableBody>
              </Table>
            </TableCard>
          </Panel>
        )
      ) : null}

      {tab === "versions" ? (
        <div className="grid gap-6">
          <Panel
            title="Versions"
            description="Publishing makes a version live for new subscribers; existing subscribers keep theirs. Another platform owner must publish what you drafted."
            actions={
              manage && catalogueData.isOwner && archived && live ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-destructive-ink"
                  onClick={() => open({ kind: "rollback" })}
                >
                  Roll back to v{archived.versionNo}
                </Button>
              ) : undefined
            }
          >
            <ol className="divide-y rounded-xl border bg-card">
              {current.versions.map((version) => {
                const blocker = publishBlocker(version);
                const delta =
                  live && version.id !== live.id
                    ? featureDelta(
                        versionLimits(live.id),
                        versionLimits(version.id),
                        matrixData.features,
                      )
                    : null;
                return (
                  <li
                    key={version.id}
                    className="flex flex-wrap items-start justify-between gap-3 p-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        v{version.versionNo}
                        <StatusBadge
                          status={versionBadge[version.status] ?? version.status}
                          label={versionStatusLabels[version.status] ?? version.status}
                          showIcon={false}
                        />
                        {version.subscribers > 0 ? (
                          <Pill>
                            {version.subscribers} subscriber{version.subscribers === 1 ? "" : "s"}
                          </Pill>
                        ) : null}
                      </p>
                      <p className="text-sm text-muted-foreground">{pricesText(version)}</p>
                      {delta &&
                      delta.added.length + delta.removed.length + delta.limitChanges.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Against live:{" "}
                          {[
                            delta.added.length ? `+${delta.added.length} features` : null,
                            delta.removed.length ? `−${delta.removed.length} features` : null,
                            delta.limitChanges.length
                              ? `${delta.limitChanges.length} limit changes`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </p>
                      ) : null}
                      <p className="text-xs text-muted-foreground">
                        {version.status === "published" || version.status === "archived"
                          ? `Published ${formatDay(version.publishedAt)}`
                          : `Created ${formatDay(version.createdAt)} by ${version.createdByName ?? "a staff member"}`}
                        {version.reason ? ` · ${version.reason}` : ""}
                      </p>
                    </div>
                    {manage && (version.status === "draft" || version.status === "review") ? (
                      <div className="flex flex-col items-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          disabled={!!blocker}
                          onClick={() => open({ kind: "publish", version })}
                        >
                          Publish v{version.versionNo}
                        </Button>
                        {blocker ? (
                          <span className="max-w-64 text-right text-xs text-muted-foreground">
                            {blocker}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </Panel>
          <Panel
            title="Change history"
            description="Plan settings, price inputs and version changes, with who made them and why."
          >
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No changes recorded.</p>
            ) : (
              <ol className="space-y-0 border-l pl-4">
                {history.map((entry) => (
                  <li key={entry.id} className="relative pb-4 last:pb-0">
                    <span
                      className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary"
                      aria-hidden
                    />
                    <p className="text-sm font-medium">
                      {actionLabels[entry.action] ?? entry.action}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatInstant(entry.at)} · {entry.actor ?? "Unknown user"} · {entry.reason}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      ) : null}

      {editing ? (
        <PlanFormDialog
          plan={current}
          templates={[]}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            toast.success("Plan settings saved.");
            await refresh();
          }}
        />
      ) : null}

      {pending ? (
        <ConfirmDialog
          open
          onOpenChange={(isOpen) => {
            if (!isOpen && !busy) setPending(null);
          }}
          title={
            pending.kind === "publish"
              ? `Publish v${pending.version.versionNo} of ${current.name}`
              : pending.kind === "rollback"
                ? `Roll back ${current.name}`
                : pending.kind === "price"
                  ? `${pending.interval === "year" ? "Yearly" : "Monthly"} base price (USD)`
                  : `Generate draft prices for ${current.name}`
          }
          description={
            pending.kind === "publish"
              ? "New subscribers get this version's prices and features immediately. Existing subscribers stay on their version."
              : pending.kind === "rollback"
                ? `v${archived?.versionNo ?? ""} becomes live again for new subscribers. Existing subscribers are not changed.`
                : pending.kind === "price"
                  ? "This changes the price book input only. Customers see it after you generate and publish a new version."
                  : "Creates a new draft version with prices for every enabled country from the current inputs, rules and exchange rates."
          }
          confirmLabel={
            pending.kind === "publish"
              ? "Publish"
              : pending.kind === "rollback"
                ? "Roll back"
                : pending.kind === "price"
                  ? "Save price"
                  : "Generate"
          }
          tone={pending.kind === "rollback" ? "destructive" : "default"}
          pending={busy}
          onConfirm={confirm}
        >
          {pending.kind === "publish"
            ? (() => {
                const delta = featureDelta(
                  versionLimits(live?.id),
                  versionLimits(pending.version.id),
                  matrixData.features,
                );
                return (
                  <div className="text-sm">
                    <p>{pricesText(pending.version)}</p>
                    {delta.added.length + delta.removed.length + delta.limitChanges.length > 0 ? (
                      <ul className="mt-1 list-disc pl-5 text-xs">
                        {delta.added.map((k) => (
                          <li key={k}>Adds {labelOf(k)}</li>
                        ))}
                        {delta.removed.map((k) => (
                          <li key={k}>Removes {labelOf(k)}</li>
                        ))}
                        {delta.limitChanges.map((c) => (
                          <li key={c.key}>
                            {labelOf(c.key)} limit {c.from ?? "none"} → {c.to ?? "none"}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })()
            : null}
          {pending.kind === "price" ? (
            <label className="text-sm">
              Amount in USD
              <Input
                className="mt-1"
                inputMode="decimal"
                placeholder={pending.interval === "year" ? "290.00 (empty removes it)" : "29.00"}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          ) : null}
          <label className="text-sm">
            Reason (recorded in the audit log)
            <Input
              className="mt-1"
              value={reason}
              maxLength={1000}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {dialogError ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive-soft p-2 text-sm text-destructive-ink"
            >
              {dialogError}
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </RecordWorkspace>
  );
}
