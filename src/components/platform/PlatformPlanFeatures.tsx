import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { History, Lock, Search } from "lucide-react";
import {
  draftPlanFeatures,
  getPlanFeatureMatrix,
  updatePlanVersionFeatures,
} from "@/lib/platform/feature-admin.functions";
import {
  auditFeatureDiff,
  changedFeatures,
  describeCell,
  pendingDependencyIssues,
  type LimitCell,
  type PlanFeatureMatrix,
  type PlanVersionRow,
} from "@/lib/platform/feature-admin";
import { platformDate } from "@/lib/platform/support";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { RecordLookupSelect } from "@/components/lookup/RecordLookupSelect";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

const QUERY_KEY = ["platform", "plan-features"] as const;

const STATUS_VARIANT = {
  draft: "info",
  review: "warning",
  published: "success",
  archived: "secondary",
} as const;

const ACTION_LABEL: Record<string, string> = {
  "plan.limits_drafted": "Draft created",
  "plan.limits_updated": "Draft edited",
  "price.draft": "Price draft",
  "price.publish": "Published",
  "price.rollback": "Rolled back",
};

type Plan = PlanFeatureMatrix["plans"][number];

function pickVersion(plan: Plan | undefined, versionId: string): PlanVersionRow | undefined {
  if (!plan) return undefined;
  return (
    plan.versions.find((v) => v.id === versionId) ??
    plan.versions.find((v) => v.status === "published") ??
    plan.versions[0]
  );
}

/** Parses a limit field: blank is unlimited; anything else must be a whole number ≥ 0. */
function parseLimit(text: string): { ok: true; value: number | null } | { ok: false } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? { ok: true, value } : { ok: false };
}

export function PlatformPlanFeatures() {
  const load = useServerFn(getPlanFeatureMatrix);
  const draft = useServerFn(draftPlanFeatures);
  const update = useServerFn(updatePlanVersionFeatures);
  const cache = useQueryClient();
  const [planCode, setPlanCode] = useState("");
  const [versionId, setVersionId] = useState("");
  const [enabledEdits, setEnabledEdits] = useState<Record<string, boolean>>({});
  const [limitText, setLimitText] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => load({ data: { planCode: null } }),
    retry: false,
  });

  const resetEdits = () => {
    setEnabledEdits({});
    setLimitText({});
    setReason("");
  };

  const save = useMutation({
    mutationFn: async (input: {
      mode: "update" | "draft";
      version: PlanVersionRow;
      plan: Plan;
      changes: ReturnType<typeof changedFeatures>;
    }) =>
      input.mode === "update"
        ? update({ data: { versionId: input.version.id, changes: input.changes, reason } }).then(
            (result) => ({ versionId: result.versionId, status: result.status, created: false }),
          )
        : draft({ data: { planCode: input.plan.code, changes: input.changes, reason } }).then(
            (result) => ({ versionId: result.versionId, status: result.status, created: true }),
          ),
    onSuccess: async (result) => {
      setNotice(
        result.created
          ? result.status === "review"
            ? "Draft created and sent for owner review. Customers are not affected until it is published."
            : "Draft created. Customers are not affected until it is published."
          : "Draft saved. Customers are not affected until it is published.",
      );
      resetEdits();
      setVersionId(result.versionId);
      await cache.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  if (query.isPending) return <LoadingState rows={6} />;
  if (query.isError)
    return <QueryErrorState queries={[query]} title="Could not load plan features" />;
  const matrix = query.data;
  if (matrix.plans.length === 0)
    return (
      <EmptyState
        title="No plans in the catalogue"
        description="Plans are created through the billing catalogue. Once a plan exists, its features appear here."
      />
    );

  const plan = matrix.plans.find((p) => p.code === planCode) ?? matrix.plans[0];
  const version = pickVersion(plan, versionId);
  if (!plan || !version)
    return (
      <EmptyState
        title="This plan has no versions yet"
        description="Draft prices for the plan in the billing console to create its first version."
      />
    );

  const editMode: "update" | "draft" | "readonly" = version.editable
    ? "update"
    : matrix.canEdit && version.status === "published"
      ? "draft"
      : "readonly";

  const cellFor = (key: string, defaultEnabled: boolean): LimitCell => {
    const stored = version.limits[key];
    const enabled = enabledEdits[key] ?? (stored ? stored.enabled : defaultEnabled);
    const text = limitText[key];
    const parsed = text === undefined ? null : parseLimit(text);
    const limit = parsed && parsed.ok ? parsed.value : (stored?.limit ?? null);
    return { enabled, limit };
  };

  const edits: Record<string, LimitCell> = {};
  const invalidLimits: string[] = [];
  for (const feature of matrix.features) {
    const touched = feature.key in enabledEdits || feature.key in limitText;
    if (!touched) continue;
    const text = limitText[feature.key];
    if (text !== undefined && !parseLimit(text).ok) invalidLimits.push(feature.label);
    edits[feature.key] = cellFor(feature.key, feature.defaultEnabled);
  }
  const changes = changedFeatures(version.limits, edits, matrix.features);
  const issues = pendingDependencyIssues({
    limits: version.limits,
    changes,
    features: matrix.features,
    dependencies: matrix.dependencies,
  });
  const needle = search.trim().toLowerCase();
  const visible = matrix.features.filter((f) =>
    `${f.label} ${f.key} ${f.module} ${f.description}`.toLowerCase().includes(needle),
  );
  const planVersionIds = new Set(plan.versions.map((v) => v.id));
  const history = matrix.history.filter((h) => planVersionIds.has(h.versionId));
  const meteredKeys = new Set(
    matrix.features.filter((f) => f.metering !== "none").map((f) => f.key),
  );
  const canSubmit =
    editMode !== "readonly" &&
    changes.length > 0 &&
    issues.length === 0 &&
    invalidLimits.length === 0 &&
    reason.trim().length >= 3 &&
    !save.isPending;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border bg-card p-4 md:p-5">
        <div className="grid gap-3 md:grid-cols-[220px_260px_minmax(200px,1fr)]">
          <label className="text-sm font-medium">
            Plan
            <RecordLookupSelect
              className="mt-1 w-full"
              aria-label="Plan"
              value={plan.code}
              onValueChange={(code) => {
                setPlanCode(code);
                setVersionId("");
                resetEdits();
                setNotice(null);
              }}
            >
              {matrix.plans.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                  {p.isActive ? "" : " (inactive)"}
                </option>
              ))}
            </RecordLookupSelect>
          </label>
          <label className="text-sm font-medium">
            Version
            <RecordLookupSelect
              className="mt-1 w-full"
              aria-label="Plan version"
              value={version.id}
              onValueChange={(id) => {
                setVersionId(id);
                resetEdits();
                setNotice(null);
              }}
            >
              {plan.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.versionNo} · {v.status}
                </option>
              ))}
            </RecordLookupSelect>
          </label>
          <label className="relative text-sm font-medium">
            Find a feature
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-muted-foreground" />
            <Input
              className="mt-1 pl-9"
              aria-label="Find a feature"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, key or module"
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={STATUS_VARIANT[version.status]}>{version.status}</Badge>
          <span>Created {platformDate(version.createdAt)}</span>
          {version.publishedAt ? (
            <span>· Published {platformDate(version.publishedAt)}</span>
          ) : null}
          {version.reason ? <span>· “{version.reason}”</span> : null}
        </div>
        <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground" role="note">
          {editMode === "readonly" ? (
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          ) : null}
          {editMode === "update"
            ? "You drafted this version, so you can edit it here. It is published separately from the billing console by a platform owner."
            : editMode === "draft"
              ? "Published versions are immutable. Saving creates a new draft from the published version with your changes."
              : version.status === "published" || version.status === "archived"
                ? "Published and archived versions are immutable."
                : "Only the person who drafted this version can edit it. Start a new draft from the published version instead."}
        </p>
      </section>

      {notice ? (
        <p
          role="status"
          className="rounded-lg border bg-success-soft px-4 py-3 text-sm text-success-ink"
        >
          {notice}
        </p>
      ) : null}

      <section className="overflow-hidden rounded-xl border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <caption className="sr-only">
              Features on {plan.name} version {version.versionNo}
            </caption>
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Feature
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Type
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Included
                </th>
                <th scope="col" className="px-4 py-2.5 font-medium">
                  Limit
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-muted-foreground">
                    No feature matches “{search}”.
                  </td>
                </tr>
              ) : (
                visible.map((feature) => {
                  const metered = feature.metering !== "none";
                  const cell = cellFor(feature.key, feature.defaultEnabled);
                  const changed = changes.some((c) => c.featureKey === feature.key);
                  const text = limitText[feature.key];
                  const invalid = text !== undefined && !parseLimit(text).ok;
                  return (
                    <tr key={feature.key} className={changed ? "bg-info-soft/40" : "border-t"}>
                      <td className="px-4 py-3">
                        <div className="font-medium">
                          {feature.label}
                          {feature.availability === "coming_soon" ? (
                            <Badge variant="warning" className="ml-2">
                              Coming soon
                            </Badge>
                          ) : null}
                        </div>
                        <code className="text-[11px] text-muted-foreground">{feature.key}</code>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {metered ? `Metered · ${feature.metering}` : "On/off"}
                      </td>
                      <td className="px-4 py-3">
                        <Switch
                          aria-label={`${feature.label} included`}
                          checked={cell.enabled}
                          disabled={editMode === "readonly"}
                          onCheckedChange={(checked) =>
                            setEnabledEdits({ ...enabledEdits, [feature.key]: checked })
                          }
                        />
                      </td>
                      <td className="px-4 py-3">
                        {metered ? (
                          <div>
                            <Input
                              aria-label={`${feature.label} limit`}
                              aria-invalid={invalid}
                              inputMode="numeric"
                              className="h-9 w-32"
                              disabled={editMode === "readonly" || !cell.enabled}
                              value={text ?? (cell.limit === null ? "" : String(cell.limit))}
                              placeholder="Unlimited"
                              onChange={(e) =>
                                setLimitText({ ...limitText, [feature.key]: e.target.value })
                              }
                            />
                            {invalid ? (
                              <p className="mt-1 text-xs text-destructive">Use a whole number.</p>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {editMode !== "readonly" ? (
        <section className="space-y-3 rounded-xl border bg-card p-4 md:p-5">
          <h2 className="font-semibold">
            {changes.length === 0
              ? "No unsaved changes"
              : `${changes.length} unsaved change${changes.length === 1 ? "" : "s"}`}
          </h2>
          {issues.length > 0 ? (
            <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-destructive">
              {issues.map((issue) => (
                <li key={`${issue.featureKey}:${issue.otherKey}:${issue.kind}`}>{issue.message}</li>
              ))}
            </ul>
          ) : null}
          {invalidLimits.length > 0 ? (
            <p role="alert" className="text-sm text-destructive">
              Fix the limit for {invalidLimits.join(", ")}.
            </p>
          ) : null}
          <label className="block text-sm font-medium">
            Reason for this change
            <Input
              className="mt-1"
              aria-label="Reason for this change"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Why are these features changing?"
              minLength={3}
              maxLength={1000}
              required
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={() => {
                setNotice(null);
                save.mutate({ mode: editMode, version, plan, changes });
              }}
            >
              {save.isPending
                ? "Saving…"
                : editMode === "update"
                  ? `Save draft v${version.versionNo}`
                  : "Create draft with these changes"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={changes.length === 0 || save.isPending}
              onClick={resetEdits}
            >
              Discard changes
            </Button>
          </div>
          {save.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {friendlyAuthError(save.error)}
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="rounded-xl border bg-card p-4 md:p-5">
        <h2 className="flex items-center gap-2 font-semibold">
          <History className="size-4" aria-hidden /> Change history
        </h2>
        {history.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            No plan-feature changes have been recorded for this plan yet.
          </p>
        ) : (
          <ol className="mt-3 space-y-3">
            {history.map((entry) => {
              const diffs = auditFeatureDiff(entry.before, entry.after);
              const v = plan.versions.find((row) => row.id === entry.versionId);
              return (
                <li key={String(entry.id)} className="rounded-lg border p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>{ACTION_LABEL[entry.action] ?? entry.action}</strong>
                    {v ? <Badge variant="outline">v{v.versionNo}</Badge> : null}
                    <span className="text-xs text-muted-foreground">{platformDate(entry.at)}</span>
                  </div>
                  <p className="mt-1 text-muted-foreground">“{entry.reason}”</p>
                  {diffs.length > 0 ? (
                    <ul className="mt-2 space-y-1 text-xs">
                      {diffs.map((diff) => (
                        <li key={diff.featureKey}>
                          <code>{diff.featureKey}</code>:{" "}
                          {describeCell(diff.before, meteredKeys.has(diff.featureKey))} →{" "}
                          {describeCell(diff.after, meteredKeys.has(diff.featureKey))}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
