import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Search } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import {
  Fact,
  FactGrid,
  Panel,
  Pill,
  RecordTabs,
} from "@/components/platform/admin-ui";
import { recordTabClass } from "@/lib/platform/admin-ui-classes";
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
import { RecordWorkspace } from "@/components/workspace/RecordWorkspace";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { listFeatureRollouts } from "@/lib/platform/feature-admin.functions";
import {
  availabilityLabels,
  featureRelations,
  industryStatusBadge,
  industryStatusLabels,
  previewDependencyIssues,
  ruleChanges,
  type CatalogueHistoryEntry,
  type Industry,
  type IndustryStatus,
} from "@/lib/platform/product-catalogue";
import {
  getProductCatalogue,
  saveIndustry,
  setIndustryFeatureRules,
} from "@/lib/platform/product-catalogue.functions";
import { formatDay, formatInstant } from "@/lib/platform/subscription-format";

type Tab = "overview" | "features" | "history";
const tabLabels: Record<Tab, string> = {
  overview: "Overview",
  features: "Feature eligibility",
  history: "History",
};

const actionLabels: Record<string, string> = {
  "industry.created": "Industry created",
  "industry.updated": "Details updated",
  "industry.features_set": "Feature eligibility changed",
};

function describeChange(entry: CatalogueHistoryEntry, label: (key: string) => string): string[] {
  const before = (entry.before ?? {}) as Record<string, unknown>;
  const after = (entry.after ?? {}) as Record<string, unknown>;
  if (entry.action === "industry.features_set") {
    const lines: string[] = [];
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of [...keys].sort()) {
      const was = before[key] === false;
      const now = after[key] === false;
      if (was !== now) lines.push(`${label(key)}: ${now ? "excluded" : "eligible again"}`);
    }
    return lines;
  }
  const fields: [string, string][] = [
    ["name", "Name"],
    ["status", "Status"],
    ["description", "Description"],
    ["sort_order", "Display order"],
  ];
  return fields
    .filter(([key]) => JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
    .map(([key, name]) => {
      const value = after[key];
      const text =
        key === "status" && typeof value === "string"
          ? (industryStatusLabels[value as IndustryStatus] ?? value)
          : String(value ?? "—");
      return `${name}: ${text}`;
    });
}

type StatusAction = { to: IndustryStatus; title: string; description: string; confirm: string };

function statusActions(industry: Industry): StatusAction[] {
  if (industry.code === "general_business") return [];
  if (industry.status === "draft") {
    return [
      {
        to: "active",
        title: `Activate ${industry.name}`,
        description:
          "Businesses can choose this industry in Settings. Its feature exclusions apply to them immediately.",
        confirm: "Activate",
      },
    ];
  }
  if (industry.status === "active") {
    return [
      {
        to: "draft",
        title: `Move ${industry.name} back to draft`,
        description:
          "New businesses can no longer choose it. Businesses already using it keep it and its rules.",
        confirm: "Move to draft",
      },
      {
        to: "retired",
        title: `Deactivate ${industry.name}`,
        description:
          "Retires the industry. The server refuses this while any business still uses it.",
        confirm: "Deactivate",
      },
    ];
  }
  return [
    {
      to: "active",
      title: `Reactivate ${industry.name}`,
      description: "Businesses can choose this industry again.",
      confirm: "Reactivate",
    },
  ];
}

export function PlatformIndustryDetailScreen({ code, tab }: { code: string; tab: Tab }) {
  const cache = useQueryClient();
  const loadCatalogue = useServerFn(getProductCatalogue);
  const loadFeatures = useServerFn(listFeatureRollouts);
  const save = useServerFn(saveIndustry);
  const setRules = useServerFn(setIndustryFeatureRules);
  const catalogue = useQuery({
    queryKey: ["platform", "product-catalogue"],
    queryFn: () => loadCatalogue(),
    retry: false,
  });
  const features = useQuery({
    queryKey: ["platform", "feature-rollouts", null],
    queryFn: () => loadFeatures({ data: { featureKey: null } }),
    retry: false,
  });
  const [editing, setEditing] = useState(false);
  const [statusAction, setStatusAction] = useState<StatusAction | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const [confirmRules, setConfirmRules] = useState(false);
  const [filter, setFilter] = useState("");

  const industry = catalogue.data?.industries.find((i) => i.code === code);
  const labelOf = useMemo(() => {
    const map = new Map((features.data?.features ?? []).map((f) => [f.key, f.label]));
    return (key: string) => map.get(key) ?? key.replaceAll("_", " ");
  }, [features.data]);

  if (catalogue.isError) {
    return <QueryErrorState queries={[catalogue]} title="Could not load this industry" />;
  }
  if (!catalogue.data) return <LoadingState rows={6} />;
  if (!industry) {
    return (
      <EmptyState
        title="Industry not found"
        description="It may have been renamed or the link is wrong. Return to Industries to choose one."
        action={
          <Button asChild size="sm" variant="outline">
            <Link to="/platform/industries">Back to industries</Link>
          </Button>
        }
      />
    );
  }

  const canManage = catalogue.data.canManage;
  const stored = new Set(industry.rules.filter((r) => !r.eligible).map((r) => r.featureKey));
  const ineligible = draft ?? stored;
  const dependencies = catalogue.data.dependencies;
  const issues = previewDependencyIssues(ineligible, dependencies, labelOf);
  const changes = ruleChanges(industry.rules, ineligible);
  const locked = industry.code === "general_business";

  async function refresh() {
    await cache.invalidateQueries({ queryKey: ["platform", "product-catalogue"] });
  }

  async function applyStatus() {
    if (!statusAction || !industry) return;
    if (reason.trim().length < 3) {
      setDialogError("Enter a reason of at least 3 characters.");
      return;
    }
    setPending(true);
    setDialogError(null);
    try {
      await save({
        data: {
          code: industry.code,
          name: industry.name,
          description: industry.description ?? "",
          status: statusAction.to,
          sortOrder: industry.sortOrder,
          expectedVersion: industry.version,
          reason: reason.trim(),
        },
      });
      toast.success(
        `${industry.name} is now ${industryStatusLabels[statusAction.to].toLowerCase()}.`,
      );
      setStatusAction(null);
      setReason("");
      await refresh();
    } catch (failure) {
      setDialogError(friendlyAuthError(failure));
    } finally {
      setPending(false);
    }
  }

  async function applyRules() {
    if (!industry) return;
    if (reason.trim().length < 3) {
      setDialogError("Enter a reason of at least 3 characters.");
      return;
    }
    setPending(true);
    setDialogError(null);
    try {
      const result = await setRules({
        data: {
          code: industry.code,
          expectedVersion: industry.version,
          changes,
          reason: reason.trim(),
        },
      });
      toast.success(
        `Feature eligibility saved (${result.changed} change${result.changed === 1 ? "" : "s"}).`,
      );
      setConfirmRules(false);
      setReason("");
      setDraft(null);
      await refresh();
    } catch (failure) {
      setDialogError(friendlyAuthError(failure));
    } finally {
      setPending(false);
    }
  }

  const groups = new Map<
    string,
    { key: string; label: string; availability: string; killSwitch: boolean }[]
  >();
  const text = filter.trim().toLowerCase();
  for (const feature of features.data?.features ?? []) {
    if (text && !feature.label.toLowerCase().includes(text) && !feature.key.includes(text))
      continue;
    const list = groups.get(feature.module) ?? [];
    list.push(feature);
    groups.set(feature.module, list);
  }
  const history = catalogue.data.history.filter((h) => h.entityId === industry.code);

  return (
    <RecordWorkspace
      title={industry.name}
      breadcrumbs={[{ label: "Industries", to: "/platform/industries" }, { label: industry.name }]}
      description={industry.description ?? "No description yet."}
      meta={
        <StatusBadge
          status={industryStatusBadge[industry.status]}
          label={industryStatusLabels[industry.status]}
        />
      }
      actions={
        canManage ? (
          <>
            <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(true)}>
              Edit details
            </Button>
            {statusActions(industry).map((action) => (
              <Button
                key={action.to}
                type="button"
                size="sm"
                variant="outline"
                className={action.to === "retired" ? "text-destructive-ink" : undefined}
                onClick={() => {
                  setDialogError(null);
                  setStatusAction(action);
                }}
              >
                {action.confirm}
              </Button>
            ))}
          </>
        ) : undefined
      }
      related={
        <FactGrid>
          <Fact label="Businesses">{industry.customers}</Fact>
          <Fact label="Active subscriptions">{industry.activeSubscriptions}</Fact>
          <Fact label="Excluded features">
            {stored.size === 0 ? "None — every feature eligible" : stored.size}
          </Fact>
          <Fact label="Last change">
            {formatDay(industry.updatedAt)}
            {industry.updatedBy ? ` · ${industry.updatedBy}` : ""}
          </Fact>
        </FactGrid>
      }
    >
      {industry.dependencyIssues.length > 0 ? (
        <div
          role="alert"
          className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive-soft p-3 text-sm text-destructive-ink"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Stored rules break a dependency:{" "}
            {industry.dependencyIssues
              .map((i) => `${i.featureLabel} requires ${i.requiresLabel}`)
              .join("; ")}
            . Fix them on the Feature eligibility tab.
          </span>
        </div>
      ) : null}

      <RecordTabs label="Industry sections">
        {(Object.keys(tabLabels) as Tab[]).map((item) => (
          <Link
            key={item}
            to="/platform/industries/$code"
            params={{ code: industry.code }}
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
          <Panel title="Identity">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Fact label="Code">
                <span className="font-mono text-xs">{industry.code}</span>
              </Fact>
              <Fact label="Display order">{industry.sortOrder}</Fact>
              <Fact label="Version">{industry.version}</Fact>
              <Fact label="Created">{formatDay(industry.createdAt)}</Fact>
            </dl>
          </Panel>
          <Panel
            title="How this industry affects access"
            description="The single entitlement evaluator applies these in order. Earlier steps win."
          >
            <ol className="grid gap-2 text-sm sm:grid-cols-5">
              {[
                ["Kill switches", "Global feature stops"],
                ["Suspension", "Suspended businesses"],
                [
                  "Industry",
                  locked
                    ? "General business excludes nothing"
                    : `${stored.size} feature${stored.size === 1 ? "" : "s"} excluded here`,
                ],
                ["Customer overrides and add-ons", "Grants for one business"],
                ["Trial and plan", "What the business pays for"],
              ].map(([title, detail], index) => (
                <li
                  key={title}
                  className={`rounded-lg border p-3 ${title === "Industry" ? "border-primary/50 bg-primary/5" : "bg-card"}`}
                >
                  <span className="text-xs text-muted-foreground">{index + 1}</span>
                  <p className="font-medium">{title}</p>
                  <p className="text-xs text-muted-foreground">{detail}</p>
                </li>
              ))}
            </ol>
          </Panel>
          <Panel title="Excluded features">
            {stored.size === 0 ? (
              <p className="text-sm text-muted-foreground">
                Every feature is eligible. Plans and add-ons decide what each business receives.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {[...stored].sort().map((key) => (
                  <li key={key}>
                    <Link
                      to="/platform/features/$featureKey"
                      params={{ featureKey: key }}
                      className="inline-flex rounded-full border px-2.5 py-1 text-xs hover:bg-muted"
                    >
                      {labelOf(key)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === "features" ? (
        features.isError ? (
          <QueryErrorState queries={[features]} title="Could not load the feature catalogue" />
        ) : !features.data ? (
          <LoadingState rows={6} />
        ) : (
          <div className="grid gap-4">
            {locked ? (
              <p className="rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground">
                General business keeps every feature eligible, so businesses without a specific
                industry are never restricted.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="relative block w-full max-w-sm">
                <span className="sr-only">Search features</span>
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Search features"
                  className="h-9 pl-8"
                />
              </label>
              {canManage && !locked ? (
                <div className="flex items-center gap-2">
                  <span role="status" className="text-sm text-muted-foreground">
                    {changes.length === 0
                      ? "No unsaved changes"
                      : `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}`}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={changes.length === 0}
                    onClick={() => setDraft(null)}
                  >
                    Discard
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={changes.length === 0 || issues.length > 0}
                    onClick={() => {
                      setDialogError(null);
                      setConfirmRules(true);
                    }}
                  >
                    Review and save
                  </Button>
                </div>
              ) : null}
            </div>
            {issues.length > 0 ? (
              <div
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive-soft p-3 text-sm text-destructive-ink"
              >
                These changes break a dependency and cannot be saved:
                <ul className="mt-1 list-disc pl-5">
                  {issues.map((i) => (
                    <li key={`${i.featureKey}-${i.requiresKey}`}>
                      {i.featureLabel} requires {i.requiresLabel}. Exclude both, or keep{" "}
                      {i.requiresLabel} eligible.
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {groups.size === 0 ? (
              <EmptyState compact title="No features match" description="Try another search." />
            ) : (
              [...groups.entries()]
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([module, list]) => (
                  <Panel key={module} title={module.replaceAll("_", " ")}>
                    <TableCard>
                      <Table aria-label={`${module} features`}>
                        <TableHeader>
                          <TableRow>
                            <TableHead className="w-28">Eligible</TableHead>
                            <TableHead>Feature</TableHead>
                            <TableHead>Dependencies</TableHead>
                            <TableHead>Availability</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {list.map((feature) => {
                            const eligible = !ineligible.has(feature.key);
                            const relations = featureRelations(feature.key, dependencies);
                            const changed = stored.has(feature.key) !== ineligible.has(feature.key);
                            return (
                              <TableRow
                                key={feature.key}
                                className={changed ? "bg-primary/5" : undefined}
                              >
                                <TableCell>
                                  <label className="inline-flex items-center gap-2">
                                    <input
                                      type="checkbox"
                                      className="size-4"
                                      checked={eligible}
                                      disabled={!canManage || locked}
                                      aria-label={`${feature.label} eligible`}
                                      onChange={(event) => {
                                        const next = new Set(ineligible);
                                        if (event.target.checked) next.delete(feature.key);
                                        else next.add(feature.key);
                                        setDraft(next);
                                      }}
                                    />
                                    <span className="text-xs text-muted-foreground">
                                      {eligible ? "Yes" : "No"}
                                    </span>
                                  </label>
                                </TableCell>
                                <TableCell>
                                  <Link
                                    to="/platform/features/$featureKey"
                                    params={{ featureKey: feature.key }}
                                    className="font-medium hover:text-primary hover:underline"
                                  >
                                    {feature.label}
                                  </Link>
                                  <span className="block font-mono text-xs text-muted-foreground">
                                    {feature.key}
                                  </span>
                                </TableCell>
                                <TableCell className="text-xs text-muted-foreground">
                                  {relations.requires.length > 0
                                    ? `Requires ${relations.requires.map(labelOf).join(", ")}`
                                    : null}
                                  {relations.requires.length > 0 &&
                                  relations.requiredBy.length > 0 ? (
                                    <br />
                                  ) : null}
                                  {relations.requiredBy.length > 0
                                    ? `Needed by ${relations.requiredBy.map(labelOf).join(", ")}`
                                    : null}
                                  {relations.requires.length + relations.requiredBy.length === 0
                                    ? "—"
                                    : null}
                                </TableCell>
                                <TableCell>
                                  <div className="flex flex-wrap gap-1">
                                    <Pill>
                                      {availabilityLabels[feature.availability] ??
                                        feature.availability}
                                    </Pill>
                                    {feature.killSwitch ? (
                                      <Pill tone="danger">Kill switch on</Pill>
                                    ) : null}
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </TableCard>
                  </Panel>
                ))
            )}
          </div>
        )
      ) : null}

      {tab === "history" ? (
        <Panel
          title="Change history"
          description="Every change to this industry, with who made it and why."
        >
          {history.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No changes recorded since the catalogue was created.
            </p>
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
                  <ul className="mt-1 text-xs text-muted-foreground">
                    {describeChange(entry, labelOf).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      ) : null}

      {editing ? (
        <IndustryFormDialog
          industry={industry}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            toast.success("Industry details saved.");
            await refresh();
          }}
        />
      ) : null}

      {statusAction ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) {
              setStatusAction(null);
              setReason("");
            }
          }}
          title={statusAction.title}
          description={statusAction.description}
          confirmLabel={statusAction.confirm}
          tone={statusAction.to === "retired" ? "destructive" : "default"}
          pending={pending}
          onConfirm={applyStatus}
        >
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

      {confirmRules ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) setConfirmRules(false);
          }}
          title={`Save feature eligibility for ${industry.name}`}
          description={`${industry.customers} business${industry.customers === 1 ? "" : "es"} use this industry. Excluded features stop being available to them, whatever their plan.`}
          confirmLabel="Save eligibility"
          pending={pending}
          onConfirm={applyRules}
        >
          <ul className="max-h-40 list-disc overflow-auto pl-5 text-sm">
            {changes.map((change) => (
              <li key={change.featureKey}>
                {labelOf(change.featureKey)}:{" "}
                {change.eligible === false ? "exclude" : "make eligible"}
              </li>
            ))}
          </ul>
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
