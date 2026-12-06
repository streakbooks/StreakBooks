import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { TableCard } from "@/components/common/table-card";
import { Panel, Pill } from "@/components/platform/admin-ui";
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
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  changedFeatures,
  type LimitCell,
  type PlanFeatureMatrix,
} from "@/lib/platform/feature-admin";
import {
  draftPlanFeatures,
  updatePlanVersionFeatures,
} from "@/lib/platform/feature-admin.functions";
import {
  featureDelta,
  includedFeatures,
  versionIssues,
  type CataloguePlan,
} from "@/lib/platform/plan-catalogue";
import { formatFeatureLimit, isByteMetered } from "@/lib/platform/limit-format";
import { featureRelations } from "@/lib/platform/product-catalogue";

/**
 * Assign features and limits to a plan. Changes go into a draft version (the open draft when you
 * created it, otherwise a new draft forked from the live version), are validated by the database,
 * and reach customers only when another owner publishes. Every dependency problem is shown, and the
 * server refuses to publish while any remain.
 */
export function PlanFeatureEditor({
  plan,
  matrix,
  canManage,
}: {
  plan: CataloguePlan;
  matrix: PlanFeatureMatrix;
  canManage: boolean;
}) {
  const cache = useQueryClient();
  const draftNew = useServerFn(draftPlanFeatures);
  const updateDraft = useServerFn(updatePlanVersionFeatures);
  const versions = matrix.plans.find((p) => p.code === plan.code)?.versions ?? [];
  const live = versions.find((v) => v.status === "published") ?? null;
  const draft =
    versions
      .filter((v) => v.status === "draft" || v.status === "review")
      .sort((a, b) => b.versionNo - a.versionNo)[0] ?? null;
  const target = draft?.editable ? draft : null;
  const baseLimits = target?.limits ?? live?.limits ?? draft?.limits ?? {};
  const [edits, setEdits] = useState<Record<string, LimitCell>>({});
  const [filter, setFilter] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const working: Record<string, LimitCell> = { ...baseLimits, ...edits };
  const included = includedFeatures(working, matrix.features);
  const changes = changedFeatures(baseLimits, edits, matrix.features);
  const issues = versionIssues(working, matrix);
  const delta = featureDelta(live?.limits ?? {}, working, matrix.features);
  const labelOf = (key: string) => matrix.features.find((f) => f.key === key)?.label ?? key;
  const limitedFeatures = Object.entries(working)
    .filter(([key, cell]) => included.has(key) && cell?.limit != null)
    .map(([key, cell]) => [key, cell!.limit as number] as const)
    .sort(([a], [b]) => labelOf(a).localeCompare(labelOf(b)));
  const canSave = canManage && (target !== null || live !== null);
  const destination = target
    ? `your ${target.status === "review" ? "review" : "draft"} version v${target.versionNo}`
    : "a new draft version";

  function set(key: string, cell: LimitCell) {
    setEdits((current) => ({ ...current, [key]: cell }));
  }

  async function save() {
    if (reason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (target) {
        await updateDraft({ data: { versionId: target.id, changes, reason: reason.trim() } });
      } else {
        await draftNew({ data: { planCode: plan.code, changes, reason: reason.trim() } });
      }
      toast.success(`Saved to ${destination}. Publish it to apply the changes to new subscribers.`);
      setConfirming(false);
      setReason("");
      setEdits({});
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["platform", "plan-feature-matrix"] }),
        cache.invalidateQueries({ queryKey: ["platform", "plan-catalogue"] }),
      ]);
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setPending(false);
    }
  }

  const text = filter.trim().toLowerCase();
  const modules = new Map<string, PlanFeatureMatrix["features"]>();
  for (const feature of matrix.features) {
    if (text && !feature.label.toLowerCase().includes(text) && !feature.key.includes(text))
      continue;
    modules.set(feature.module, [...(modules.get(feature.module) ?? []), feature]);
  }
  const liveSubscribers = plan.versions.find((v) => v.status === "published")?.subscribers ?? 0;

  return (
    <div className="grid gap-5">
      <div className="rounded-xl border bg-card p-4 text-sm">
        <p className="font-medium">
          Editing{" "}
          {target
            ? `v${target.versionNo} (${target.status})`
            : live
              ? `a copy of live v${live.versionNo}`
              : "—"}
        </p>
        <p className="text-muted-foreground">
          {draft && !draft.editable
            ? `Another staff member's draft v${draft.versionNo} is open. Your changes start a separate draft from the live version.`
            : `Changes are saved to ${destination}. ${liveSubscribers} existing subscriber${liveSubscribers === 1 ? "" : "s"} keep their current version until migrated.`}
        </p>
        {!canSave && canManage ? (
          <p className="mt-1 text-warning-ink">
            This plan has no live version and its draft belongs to someone else, so it cannot be
            edited here.
          </p>
        ) : null}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {live ? (
          <Panel title="Effect for new subscribers" description="Compared with the live version.">
            {delta.added.length + delta.removed.length + delta.limitChanges.length === 0 ? (
              <p className="text-sm text-muted-foreground">No change from the live version.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {delta.added.map((k) => (
                  <li key={k} className="text-success-ink">
                    + {labelOf(k)}
                  </li>
                ))}
                {delta.removed.map((k) => (
                  <li key={k} className="text-destructive-ink">
                    − {labelOf(k)}
                  </li>
                ))}
                {delta.limitChanges.map((c) => (
                  <li key={c.key}>
                    {labelOf(c.key)}: {formatFeatureLimit(c.key, c.from)} →{" "}
                    {formatFeatureLimit(c.key, c.to)}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : (
          <Panel
            title="What this first version includes"
            description="The plan has no live version yet, so there is nothing to compare with."
          >
            <p className="text-sm">
              {included.size} feature{included.size === 1 ? "" : "s"} included.
            </p>
            {limitedFeatures.length > 0 ? (
              <ul className="mt-1 space-y-1 text-sm" aria-label="Limits in this version">
                {limitedFeatures.map(([key, value]) => (
                  <li key={key}>
                    {labelOf(key)}: {formatFeatureLimit(key, value)}
                  </li>
                ))}
              </ul>
            ) : null}
          </Panel>
        )}
        <Panel
          title="Publishing check"
          description="The server refuses to publish while any problem remains."
        >
          {issues.length === 0 ? (
            <p role="status" className="text-sm text-success-ink">
              No dependency problems. {included.size} features included.
            </p>
          ) : (
            <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-destructive-ink">
              {issues.map((i) => (
                <li key={`${i.featureKey}-${i.otherKey}`}>
                  {i.kind === "missing"
                    ? `${labelOf(i.featureKey)} needs ${labelOf(i.otherKey)}`
                    : `${labelOf(i.featureKey)} cannot be combined with ${labelOf(i.otherKey)}`}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="relative block w-full max-w-sm">
          <span className="sr-only">Search plan features</span>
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
        {canSave ? (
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
              onClick={() => setEdits({})}
            >
              Discard
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={changes.length === 0}
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
            >
              Save to draft
            </Button>
          </div>
        ) : null}
      </div>

      {[...modules.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([module, list]) => (
          <Panel key={module} title={moduleTitle(module)}>
            <TableCard>
              <Table aria-label={`${module} plan features`}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-28">Included</TableHead>
                    <TableHead>Feature</TableHead>
                    <TableHead className="w-40">Limit</TableHead>
                    <TableHead>Dependencies</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((feature) => {
                    const on = included.has(feature.key);
                    const cell = working[feature.key];
                    const limit = cell?.limit ?? null;
                    const relations = featureRelations(feature.key, matrix.dependencies);
                    const missing = relations.requires.filter((k) => !included.has(k));
                    const changed = feature.key in edits;
                    return (
                      <TableRow key={feature.key} className={changed ? "bg-primary/5" : undefined}>
                        <TableCell>
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="size-4"
                              checked={on}
                              disabled={!canSave}
                              aria-label={`${feature.label} included`}
                              onChange={(event) =>
                                set(feature.key, { enabled: event.target.checked, limit })
                              }
                            />
                            <span className="text-xs text-muted-foreground">
                              {on ? "Yes" : "No"}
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
                        <TableCell>
                          {feature.metering !== "none" && on ? (
                            <Input
                              aria-label={`${feature.label} limit`}
                              inputMode="numeric"
                              className="h-8"
                              placeholder="No limit"
                              disabled={!canSave}
                              value={limit == null ? "" : String(limit)}
                              onChange={(event) => {
                                const raw = event.target.value.trim();
                                if (raw === "") set(feature.key, { enabled: true, limit: null });
                                else if (/^\d{1,12}$/.test(raw))
                                  set(feature.key, { enabled: true, limit: Number(raw) });
                              }}
                            />
                          ) : null}
                          {feature.metering !== "none" &&
                          on &&
                          limit != null &&
                          isByteMetered(feature.key) ? (
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              = {formatFeatureLimit(feature.key, limit)} (bytes)
                            </span>
                          ) : null}
                          {feature.metering !== "none" && on ? null : (
                            <span className="text-xs text-muted-foreground">
                              {on
                                ? feature.metering === "none"
                                  ? "Not metered"
                                  : "No limit"
                                : "—"}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {missing.length > 0 && on ? (
                            <Pill tone="danger">Needs {missing.map(labelOf).join(", ")}</Pill>
                          ) : relations.requires.length > 0 ? (
                            <span className="text-muted-foreground">
                              Needs {relations.requires.map(labelOf).join(", ")}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableCard>
          </Panel>
        ))}

      {confirming ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) setConfirming(false);
          }}
          title={`Save ${changes.length} feature change${changes.length === 1 ? "" : "s"} to ${destination}`}
          description="Nothing changes for customers until another platform owner publishes the version."
          confirmLabel="Save to draft"
          pending={pending}
          onConfirm={save}
        >
          <ul className="max-h-40 list-disc overflow-auto pl-5 text-sm">
            {changes.map((c) => (
              <li key={c.featureKey}>
                {labelOf(c.featureKey)}:{" "}
                {c.enabled ? `include${c.limit != null ? ` (limit ${c.limit})` : ""}` : "remove"}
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
          {error ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive-soft p-2 text-sm text-destructive-ink"
            >
              {error}
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** "accounting" → "Accounting", "sales_receivables" → "Sales receivables". */
function moduleTitle(module: string): string {
  const words = module.replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
