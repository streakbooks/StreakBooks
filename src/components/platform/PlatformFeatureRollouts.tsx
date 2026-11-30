import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Search, ShieldAlert } from "lucide-react";
import { listFeatureRollouts, setFeatureRollout } from "@/lib/platform/feature-admin.functions";
import {
  describeRollout,
  isStaleRolloutError,
  parseAllowlist,
  rolloutIssues,
  ROLLOUT_MODE_LABELS,
  ROLLOUT_MODES,
  type AdminRolloutMode,
  type FeatureRollouts,
  type RolloutDraft,
  type RolloutRow,
} from "@/lib/platform/feature-admin";
import { platformDate } from "@/lib/platform/support";
import { friendlyAuthError } from "@/lib/auth-helpers";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const LIST_KEY = ["platform", "rollouts"] as const;

type Form = {
  mode: AdminRolloutMode;
  percent: string;
  allowlist: string;
  region: string;
  startsAt: string;
  endsAt: string;
  reason: string;
};

function isAdminMode(value: string): value is AdminRolloutMode {
  return (ROLLOUT_MODES as readonly string[]).includes(value);
}

/** ISO → value for <input type="datetime-local"> in the viewer's time zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function formFrom(row: RolloutRow | null): Form {
  return {
    mode: row && isAdminMode(row.mode) ? row.mode : "percentage",
    percent: row?.mode === "percentage" ? String(row.percent) : "10",
    allowlist: row ? row.allowlist.join("\n") : "",
    region: row?.target_region ?? "",
    startsAt: toLocalInput(row?.starts_at ?? null),
    endsAt: toLocalInput(row?.ends_at ?? null),
    reason: "",
  };
}

export function PlatformFeatureRollouts() {
  const list = useServerFn(listFeatureRollouts);
  const save = useServerFn(setFeatureRollout);
  const cache = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(formFrom(null));
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const query = useQuery({
    queryKey: LIST_KEY,
    queryFn: () => list({ data: { featureKey: null } }),
    retry: false,
  });
  const detail = useQuery({
    queryKey: [...LIST_KEY, selected],
    queryFn: () => list({ data: { featureKey: selected } }),
    enabled: selected !== null,
    retry: false,
  });

  const submit = useMutation({
    mutationFn: (draft: RolloutDraft) => save({ data: draft }),
    onSuccess: async () => {
      setNotice("Rollout saved. The previous rollout is kept in the history below.");
      setForm((current) => ({ ...current, reason: "" }));
      await cache.invalidateQueries({ queryKey: LIST_KEY });
    },
    onError: async (error) => {
      if (isStaleRolloutError(error)) await cache.invalidateQueries({ queryKey: LIST_KEY });
    },
  });

  if (query.isPending) return <LoadingState rows={6} />;
  if (query.isError) return <QueryErrorState queries={[query]} title="Could not load rollouts" />;
  const data: FeatureRollouts = query.data;
  if (data.features.length === 0)
    return (
      <EmptyState
        title="No features in the catalogue"
        description="Features are registered through the entitlement catalogue. Rollouts appear here once features exist."
      />
    );

  const needle = search.trim().toLowerCase();
  const visible = data.features.filter((f) =>
    `${f.label} ${f.key} ${f.module}`.toLowerCase().includes(needle),
  );
  const open = (key: string) => {
    const row = data.features.find((f) => f.key === key);
    setSelected(key);
    setForm(formFrom(row?.current ?? null));
    setNotice(null);
    submit.reset();
  };

  const selectedFeature = data.features.find((f) => f.key === selected) ?? null;
  const current = detail.data?.features[0]?.current ?? selectedFeature?.current ?? null;
  const { ids, invalid } = parseAllowlist(form.allowlist);
  const usesAllowlist = form.mode === "allowlist" || form.mode === "internal";
  const draft: RolloutDraft | null = selectedFeature
    ? {
        featureKey: selectedFeature.key,
        mode: form.mode,
        percent:
          form.mode === "percentage" && /^\d{1,3}$/.test(form.percent.trim())
            ? Number(form.percent.trim())
            : null,
        allowlist: usesAllowlist ? ids : [],
        targetRegion: form.mode === "region" ? form.region.trim().toUpperCase() : null,
        startsAt: fromLocalInput(form.startsAt),
        endsAt: fromLocalInput(form.endsAt),
        expectedCurrent: current?.id ?? null,
        reason: form.reason,
      }
    : null;
  const issues = draft ? rolloutIssues(draft) : [];
  if (usesAllowlist && invalid.length > 0) {
    issues.push(`Not an organisation id: ${invalid.slice(0, 3).join(", ")}`);
  }
  const shownIssues =
    form.reason.length > 0
      ? issues
      : issues.filter((issue) => !issue.startsWith("Record a reason"));

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(320px,0.9fr)_minmax(380px,1.1fr)]">
      <section className="rounded-xl border bg-card">
        <div className="border-b p-4">
          <label className="relative block text-sm font-medium">
            Find a feature
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-muted-foreground" />
            <Input
              className="mt-1 pl-9"
              aria-label="Find a rollout feature"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, key or module"
            />
          </label>
        </div>
        {visible.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No feature matches “{search}”.
          </p>
        ) : (
          <ul className="max-h-[640px] divide-y overflow-y-auto" aria-label="Features">
            {visible.map((feature) => (
              <li key={feature.key}>
                <button
                  type="button"
                  className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left text-sm transition-colors hover:bg-muted/50 ${selected === feature.key ? "bg-muted/60" : ""}`}
                  aria-current={selected === feature.key ? "true" : undefined}
                  onClick={() => open(feature.key)}
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{feature.label}</span>
                    <code className="text-[11px] text-muted-foreground">{feature.key}</code>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {describeRollout(feature.current)}
                    </span>
                  </span>
                  {feature.killSwitch ? <Badge variant="destructive">Kill switch</Badge> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        {!selectedFeature || !draft ? (
          <EmptyState
            compact
            title="Choose a feature"
            description="Select a feature to see its current rollout, change it and review its history."
          />
        ) : (
          <>
            <div className="rounded-xl border bg-card p-4 md:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{selectedFeature.label}</h2>
                  <p className="text-xs text-muted-foreground">
                    Current: {describeRollout(current)}
                  </p>
                </div>
                {selectedFeature.availability === "coming_soon" ? (
                  <Badge variant="warning">Coming soon</Badge>
                ) : null}
              </div>
              {selectedFeature.killSwitch ? (
                <p
                  role="note"
                  className="mt-3 flex gap-2 rounded-lg border border-destructive/30 bg-destructive-soft p-3 text-xs text-destructive-ink"
                >
                  <ShieldAlert className="size-4 shrink-0" aria-hidden />
                  <span>
                    A global kill switch is active and overrides any rollout. Kill switches are
                    requested and lifted only through{" "}
                    <Link to="/platform" search={{ section: "approvals" }} className="underline">
                      platform approvals
                    </Link>
                    .
                  </span>
                </p>
              ) : null}
              <p className="mt-3 text-xs text-muted-foreground">
                A rollout only narrows who gets a feature their plan or the catalogue already
                allows. Grants, add-ons, trials, revocations and kill switches keep priority.
              </p>
            </div>

            {data.canManage ? (
              <form
                className="space-y-3 rounded-xl border bg-card p-4 md:p-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  setNotice(null);
                  if (issues.length === 0) submit.mutate(draft);
                }}
              >
                <h3 className="font-semibold">{current ? "Change rollout" : "Start a rollout"}</h3>
                <label className="block text-sm font-medium">
                  Who gets the feature
                  <select
                    className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm"
                    aria-label="Rollout mode"
                    value={form.mode}
                    onChange={(e) => {
                      const mode = e.target.value;
                      if (isAdminMode(mode)) setForm({ ...form, mode });
                    }}
                  >
                    {/* lookup-fixed-enum: Short schema or presentation enumeration, not selectable business records. */}
                    {ROLLOUT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {ROLLOUT_MODE_LABELS[mode]}
                      </option>
                    ))}
                  </select>
                </label>
                {form.mode === "percentage" ? (
                  <label className="block text-sm font-medium">
                    Percentage of organisations
                    <Input
                      className="mt-1 w-32"
                      aria-label="Rollout percentage"
                      inputMode="numeric"
                      value={form.percent}
                      onChange={(e) => setForm({ ...form, percent: e.target.value })}
                    />
                    <span className="mt-1 block text-xs font-normal text-muted-foreground">
                      Raising the percentage adds organisations without reshuffling existing ones.
                    </span>
                  </label>
                ) : null}
                {usesAllowlist ? (
                  <label className="block text-sm font-medium">
                    Organisation ids
                    <Textarea
                      className="mt-1 font-mono text-xs"
                      aria-label="Organisation ids"
                      rows={4}
                      value={form.allowlist}
                      onChange={(e) => setForm({ ...form, allowlist: e.target.value })}
                      placeholder="One organisation id per line"
                    />
                    <span className="mt-1 block text-xs font-normal text-muted-foreground">
                      {ids.length} organisation{ids.length === 1 ? "" : "s"}. Ids are checked on
                      save.
                    </span>
                  </label>
                ) : null}
                {form.mode === "region" ? (
                  <label className="block text-sm font-medium">
                    Region (two-letter country code)
                    <Input
                      className="mt-1 w-24 uppercase"
                      aria-label="Target region"
                      maxLength={2}
                      value={form.region}
                      onChange={(e) => setForm({ ...form, region: e.target.value })}
                      placeholder="IN"
                    />
                  </label>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm font-medium">
                    Starts {form.mode === "scheduled" ? "(required)" : "(optional)"}
                    <Input
                      type="datetime-local"
                      className="mt-1"
                      aria-label="Rollout start"
                      value={form.startsAt}
                      onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
                    />
                  </label>
                  <label className="block text-sm font-medium">
                    Ends (optional)
                    <Input
                      type="datetime-local"
                      className="mt-1"
                      aria-label="Rollout end"
                      value={form.endsAt}
                      onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
                    />
                    <span className="mt-1 block text-xs font-normal text-muted-foreground">
                      After the end, the rollout stops gating and the plan applies.
                    </span>
                  </label>
                </div>
                <label className="block text-sm font-medium">
                  Reason
                  <Input
                    className="mt-1"
                    aria-label="Rollout reason"
                    value={form.reason}
                    onChange={(e) => setForm({ ...form, reason: e.target.value })}
                    placeholder="Why is this rollout changing?"
                    minLength={3}
                    maxLength={1000}
                    required
                  />
                </label>
                {shownIssues.length > 0 ? (
                  <ul role="alert" className="list-disc space-y-1 pl-5 text-sm text-destructive">
                    {shownIssues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                ) : null}
                <Button type="submit" disabled={issues.length > 0 || submit.isPending}>
                  {submit.isPending ? "Saving…" : "Save rollout"}
                </Button>
                {notice ? (
                  <p role="status" className="text-sm text-success-ink">
                    {notice}
                  </p>
                ) : null}
                {submit.isError ? (
                  <p role="alert" className="text-sm text-destructive">
                    {isStaleRolloutError(submit.error)
                      ? "Someone changed this rollout while you were editing. The latest rollout is now shown; review it and save again."
                      : friendlyAuthError(submit.error)}
                  </p>
                ) : null}
              </form>
            ) : (
              <p className="rounded-xl border bg-muted/30 p-4 text-sm text-muted-foreground">
                You can view rollouts. Changing them needs the features.manage permission.
              </p>
            )}

            <div className="rounded-xl border bg-card p-4 md:p-5">
              <h3 className="font-semibold">Rollout history</h3>
              {detail.isPending ? (
                <LoadingState rows={3} />
              ) : detail.isError ? (
                <QueryErrorState queries={[detail]} title="Could not load rollout history" />
              ) : detail.data.history.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  No rollout has been recorded for this feature.
                </p>
              ) : (
                <ol className="mt-3 space-y-2">
                  {detail.data.history.map((row, index) => (
                    <li key={row.id} className="rounded-lg border p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong>
                          {row.mode === "killed" ? "Kill switch" : describeRollout(row)}
                        </strong>
                        {index === 0 && row.mode !== "killed" ? (
                          <Badge variant="success">Current</Badge>
                        ) : null}
                        <span className="text-xs text-muted-foreground">
                          {platformDate(row.created_at)}
                        </span>
                      </div>
                      <p className="mt-1 text-muted-foreground">“{row.reason}”</p>
                      {row.starts_at || row.ends_at ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Window: {row.starts_at ? platformDate(row.starts_at) : "now"} →{" "}
                          {row.ends_at ? platformDate(row.ends_at) : "open-ended"}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
