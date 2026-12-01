import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Fact, FactGrid, Panel, Pill } from "@/components/platform/admin-ui";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { RecordWorkspace } from "@/components/workspace/RecordWorkspace";
import { describeRollout } from "@/lib/platform/feature-admin";
import { getPlanFeatureMatrix, listFeatureRollouts } from "@/lib/platform/feature-admin.functions";
import { getPlatformContext } from "@/lib/platform/platform.functions";
import {
  availabilityLabels,
  featureRelations,
  industryStatusLabels,
  isEligible,
  planInclusion,
} from "@/lib/platform/product-catalogue";
import { getProductCatalogue } from "@/lib/platform/product-catalogue.functions";
import { formatInstant } from "@/lib/platform/subscription-format";

function FeatureChip({ featureKey, label }: { featureKey: string; label: string }) {
  return (
    <Link
      to="/platform/features/$featureKey"
      params={{ featureKey }}
      className="inline-flex items-center rounded-full border bg-card px-2.5 py-1 text-xs font-medium hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {label}
    </Link>
  );
}

export function PlatformFeatureDetailScreen({ featureKey }: { featureKey: string }) {
  const loadContext = useServerFn(getPlatformContext);
  const loadRollouts = useServerFn(listFeatureRollouts);
  const loadCatalogue = useServerFn(getProductCatalogue);
  const loadMatrix = useServerFn(getPlanFeatureMatrix);
  const context = useQuery({
    queryKey: ["platform", "context"],
    queryFn: () => loadContext(),
    staleTime: 30000,
    retry: false,
  });
  const canPlans = context.data?.permissions.includes("billing.view") ?? false;
  const rollouts = useQuery({
    queryKey: ["platform", "feature-rollouts", featureKey],
    queryFn: () => loadRollouts({ data: { featureKey } }),
    retry: false,
  });
  const all = useQuery({
    queryKey: ["platform", "feature-rollouts", null],
    queryFn: () => loadRollouts({ data: { featureKey: null } }),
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

  if (rollouts.isError || catalogue.isError || all.isError) {
    return (
      <QueryErrorState queries={[rollouts, catalogue, all]} title="Could not load this feature" />
    );
  }
  const rolloutData = rollouts.data;
  const catalogueData = catalogue.data;
  const allData = all.data;
  if (!rolloutData || !catalogueData || !allData) return <LoadingState rows={6} />;
  const feature = allData.features.find((f) => f.key === featureKey);
  if (!feature) {
    return (
      <EmptyState
        title="Feature not found"
        description="This key is not in the catalogue. Return to the feature catalogue to choose one."
        action={
          <Button asChild size="sm" variant="outline">
            <Link to="/platform/features">Back to features</Link>
          </Button>
        }
      />
    );
  }

  const label = (key: string) =>
    allData.features.find((f) => f.key === key)?.label ?? key.replaceAll("_", " ");
  const details = matrix.data?.features.find((f) => f.key === featureKey);
  const relations = featureRelations(featureKey, catalogueData.dependencies);
  const plans = matrix.data ? planInclusion(matrix.data, featureKey) : null;
  const current =
    rolloutData.features.find((f) => f.key === featureKey)?.current ?? feature.current;
  const industryRows = catalogueData.industries.map((industry) => ({
    industry,
    eligible: isEligible(industry.rules, featureKey),
  }));
  const history = [
    ...rolloutData.history
      .filter((r) => r.feature_key === featureKey)
      .map((r) => ({
        id: `rollout-${r.id}`,
        at: r.created_at,
        title: `Rollout set: ${describeRollout(r)}`,
        reason: r.reason,
      })),
    ...catalogueData.history
      .filter((h) => {
        const before = (h.before ?? {}) as Record<string, unknown>;
        const after = (h.after ?? {}) as Record<string, unknown>;
        return (
          h.action === "industry.features_set" &&
          (featureKey in before || featureKey in after) &&
          before[featureKey] !== after[featureKey]
        );
      })
      .map((h) => {
        const after = (h.after ?? {}) as Record<string, unknown>;
        return {
          id: `industry-${h.id}`,
          at: h.at,
          title: `${after[featureKey] === false ? "Excluded from" : "Made eligible for"} ${
            catalogueData.industries.find((i) => i.code === h.entityId)?.name ?? h.entityId
          }`,
          reason: h.reason,
        };
      }),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <RecordWorkspace
      title={feature.label}
      breadcrumbs={[
        { label: "Feature catalogue", to: "/platform/features" },
        { label: feature.label },
      ]}
      {...(details?.description ? { description: details.description } : {})}
      meta={
        <span className="flex flex-wrap gap-1">
          <Pill>{availabilityLabels[feature.availability] ?? feature.availability}</Pill>
          {feature.killSwitch ? <Pill tone="danger">Kill switch on</Pill> : null}
        </span>
      }
      actions={
        <Button asChild size="sm" variant="secondary">
          <Link to="/platform" search={{ section: "features" }}>
            Plan features and rollouts
          </Link>
        </Button>
      }
      related={
        <FactGrid>
          <Fact label="Key">
            <span className="font-mono text-xs">{feature.key}</span>
          </Fact>
          <Fact label="Module">{feature.module.replaceAll("_", " ")}</Fact>
          <Fact label="Category">{details?.category ?? "—"}</Fact>
          <Fact label="Metering">{details ? details.metering.replaceAll("_", " ") : "—"}</Fact>
        </FactGrid>
      }
    >
      <Panel
        title="Global availability"
        description="Kill switches and rollouts apply to every business before plans and add-ons are considered."
      >
        <dl className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-3">
          <Fact label="Kill switch">{feature.killSwitch ? "On — nobody can use it" : "Off"}</Fact>
          <Fact label="Rollout">{describeRollout(current)}</Fact>
          <Fact label="Catalogue default">
            {details
              ? details.defaultEnabled
                ? "Included unless a plan says otherwise"
                : "Excluded unless a plan includes it"
              : "—"}
          </Fact>
        </dl>
      </Panel>

      <Panel
        title="Dependencies"
        description="Checked whenever a plan version or industry package changes; invalid combinations are refused."
      >
        {relations.requires.length +
          relations.requiredBy.length +
          relations.conflicts.length +
          relations.optional.length ===
        0 ? (
          <p className="text-sm text-muted-foreground">This feature has no dependencies.</p>
        ) : (
          <div className="grid items-center gap-3 rounded-xl border bg-card p-4 md:grid-cols-[1fr_auto_1fr]">
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Needs</p>
              <div className="flex flex-wrap gap-1.5">
                {relations.requires.length === 0 ? (
                  <span className="text-xs text-muted-foreground">Nothing</span>
                ) : (
                  relations.requires.map((key) => (
                    <FeatureChip key={key} featureKey={key} label={label(key)} />
                  ))
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 justify-self-center" aria-hidden>
              <ArrowRight className="size-4 text-muted-foreground" />
              <span className="rounded-lg border-2 border-primary bg-primary/5 px-3 py-2 text-sm font-semibold">
                {feature.label}
              </span>
              <ArrowRight className="size-4 text-muted-foreground" />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">Needed by</p>
              <div className="flex flex-wrap gap-1.5">
                {relations.requiredBy.length === 0 ? (
                  <span className="text-xs text-muted-foreground">Nothing</span>
                ) : (
                  relations.requiredBy.map((key) => (
                    <FeatureChip key={key} featureKey={key} label={label(key)} />
                  ))
                )}
              </div>
            </div>
            {relations.conflicts.length > 0 || relations.optional.length > 0 ? (
              <div className="space-y-1 border-t pt-3 text-xs text-muted-foreground md:col-span-3">
                {relations.conflicts.length > 0 ? (
                  <p>Cannot be combined with: {relations.conflicts.map(label).join(", ")}</p>
                ) : null}
                {relations.optional.length > 0 ? (
                  <p>Works better with: {relations.optional.map(label).join(", ")}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </Panel>

      <Panel title="Plans" description="What each plan's live (latest published) version includes.">
        {!canPlans ? (
          <p className="text-sm text-muted-foreground">Plan details need billing access.</p>
        ) : matrix.isError ? (
          <QueryErrorState queries={[matrix]} title="Could not load plan features" />
        ) : !plans ? (
          <LoadingState rows={3} />
        ) : (
          <TableCard>
            <Table aria-label="Plans including this feature">
              <TableHeader>
                <TableRow>
                  <TableHead>Plan</TableHead>
                  <TableHead>Live version</TableHead>
                  <TableHead>Included</TableHead>
                  <TableHead className="text-right">Limit</TableHead>
                  <TableHead>Pending draft</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {plans.map((plan) => (
                  <TableRow key={plan.planCode}>
                    <TableCell>
                      {plan.planName}
                      {!plan.isPublic ? (
                        <span className="ml-1 text-xs text-muted-foreground">(private)</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {plan.versionNo ? `v${plan.versionNo}` : "Not published"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={plan.included ? "active" : "inactive"}
                        label={
                          plan.included
                            ? plan.explicit
                              ? "Included"
                              : "Included by default"
                            : "Not included"
                        }
                        showIcon={false}
                      />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {plan.included ? (plan.limit == null ? "No limit" : plan.limit) : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {plan.draftChange
                        ? plan.draftChange.enabled
                          ? `Draft includes it${plan.draftChange.limit != null ? ` (limit ${plan.draftChange.limit})` : ""}`
                          : "Draft removes it"
                        : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        )}
      </Panel>

      <Panel
        title="Industries"
        description="An industry that excludes a feature overrides every plan for its businesses."
      >
        <TableCard>
          <Table aria-label="Industry eligibility">
            <TableHeader>
              <TableRow>
                <TableHead>Industry</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Eligibility</TableHead>
                <TableHead className="text-right">Businesses</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {industryRows.map(({ industry, eligible }) => (
                <TableRow key={industry.code}>
                  <TableCell>
                    <Link
                      to="/platform/industries/$code"
                      params={{ code: industry.code }}
                      search={{ tab: "features" }}
                      className="hover:text-primary hover:underline"
                    >
                      {industry.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {industryStatusLabels[industry.status]}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={eligible ? "active" : "inactive"}
                      label={eligible ? "Eligible" : "Excluded"}
                      showIcon={false}
                    />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{industry.customers}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableCard>
      </Panel>

      <Panel
        title="History"
        description="Rollout changes and industry eligibility changes for this feature."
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
                <p className="text-sm font-medium">{entry.title}</p>
                <p className="text-xs text-muted-foreground">
                  {formatInstant(entry.at)} · {entry.reason}
                </p>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </RecordWorkspace>
  );
}
