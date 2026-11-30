import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { TableCard } from "@/components/common/table-card";
import { Fact, FactGrid, Panel, RecordTabs } from "@/components/platform/admin-ui";
import { PromotionFormDialog } from "@/components/platform/catalogue/PromotionFormDialog";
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
import { linkProviderCoupon } from "@/lib/billing/coupon-admin.functions";
import { recordTabClass } from "@/lib/platform/admin-ui-classes";
import {
  describeDiscount,
  eligibilitySummary,
  promotionActionLabels,
  promotionStatusBadge,
  promotionStatusLabels,
  redemptionStatusBadge,
  redemptionStatusLabels,
  statusAction,
  type BusinessMatch,
  type Promotion,
  type PromotionTab,
  type PromotionsData,
} from "@/lib/platform/promotions";
import {
  findBusinesses,
  getPromotions,
  setPromotionEligibility,
  setPromotionStatus,
} from "@/lib/platform/promotions.functions";
import { formatDay, formatInstant, formatMoney } from "@/lib/platform/subscription-format";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const tabLabels: Record<PromotionTab, string> = {
  overview: "Overview",
  eligibility: "Eligibility",
  redemptions: "Redemptions",
  history: "History",
};

export function PlatformPromotionDetailScreen({ code, tab }: { code: string; tab: PromotionTab }) {
  const cache = useQueryClient();
  const load = useServerFn(getPromotions);
  const setStatus = useServerFn(setPromotionStatus);
  const query = useQuery({
    queryKey: ["platform", "promotions"],
    queryFn: () => load(),
    retry: false,
  });
  const [editing, setEditing] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const names = useMemo(
    () => ({
      plans: new Map((query.data?.plans ?? []).map((p) => [p.code, p.name])),
      industries: new Map((query.data?.industries ?? []).map((i) => [i.code, i.name])),
    }),
    [query.data],
  );

  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not load this promo code" />;
  }
  const data = query.data;
  if (!data) return <LoadingState rows={6} />;
  const promotion = data.promotions.find((p) => p.code === code);
  if (!promotion) {
    return (
      <EmptyState
        title="Promo code not found"
        description="Return to Promotions and choose a code."
        action={
          <Button asChild size="sm" variant="outline">
            <Link to="/platform/promotions">Back to promotions</Link>
          </Button>
        }
      />
    );
  }
  const current: Promotion = promotion;
  const action = data.canManage ? statusAction(current, data.today) : null;
  const redemptions = data.redemptions.filter((r) => r.offerCode === current.code);
  const history = data.history.filter((h) => h.code === current.code);
  const refresh = () => cache.invalidateQueries({ queryKey: ["platform", "promotions"] });

  async function confirmStatus() {
    if (!action) return;
    if (reason.trim().length < 3) {
      setDialogError("Enter a reason of at least 3 characters.");
      return;
    }
    setBusy(true);
    setDialogError(null);
    try {
      await setStatus({
        data: { code: current.code, active: action.kind === "resume", reason: reason.trim() },
      });
      toast.success(
        action.kind === "resume"
          ? `${current.code} is on.`
          : `${current.code} is suspended. Checkouts can no longer use it.`,
      );
      setStatusOpen(false);
      await refresh();
    } catch (failure) {
      setDialogError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecordWorkspace
      title={current.code}
      breadcrumbs={[{ label: "Promotions", to: "/platform/promotions" }, { label: current.code }]}
      {...(current.name && current.name !== current.code ? { description: current.name } : {})}
      meta={
        <StatusBadge
          status={promotionStatusBadge[current.status]}
          label={promotionStatusLabels[current.status]}
        />
      }
      actions={
        data.canManage ? (
          <span className="flex flex-wrap gap-2">
            {action ? (
              <Button
                type="button"
                size="sm"
                variant={action.kind === "suspend" ? "outline" : "default"}
                disabled={!!action.disabledReason}
                title={action.disabledReason ?? undefined}
                onClick={() => {
                  setReason("");
                  setDialogError(null);
                  setStatusOpen(true);
                }}
              >
                {action.kind === "suspend" ? "Suspend" : "Turn on"}
              </Button>
            ) : null}
            {current.kind === "percent" || current.kind === "amount" ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(true)}>
                Edit code
              </Button>
            ) : null}
          </span>
        ) : undefined
      }
      related={
        <FactGrid>
          <Fact label="Discount">{describeDiscount(current)}</Fact>
          <Fact label="Redeemed">
            {current.redemptionCount}
            {current.maxRedemptions != null ? ` of ${current.maxRedemptions}` : ""}
            {current.reserved ? ` · ${current.reserved} in checkout` : ""}
          </Fact>
          <Fact label="Dates">
            {current.startsOn ? formatDay(current.startsOn) : "Now"} –{" "}
            {current.endsOn ? formatDay(current.endsOn) : "no end date"}
          </Fact>
          <Fact label="Who can use it">{eligibilitySummary(current, names).join(" · ")}</Fact>
        </FactGrid>
      }
    >
      {current.status === "suspended" ? (
        <p className="rounded-xl border bg-warning-soft p-3 text-sm text-warning-ink">
          Suspended {formatInstant(current.suspendedAt)}
          {current.suspendedReason ? `: ${current.suspendedReason}` : ""}. Checkouts cannot use this
          code; discounts already given are unchanged.
        </p>
      ) : null}

      <RecordTabs label="Promo code sections">
        {(Object.keys(tabLabels) as PromotionTab[]).map((item) => (
          <Link
            key={item}
            to="/platform/promotions/$code"
            params={{ code: current.code }}
            search={{ tab: item === "overview" ? undefined : item }}
            aria-current={tab === item ? "page" : undefined}
            className={recordTabClass(tab === item)}
          >
            {tabLabels[item]}
          </Link>
        ))}
      </RecordTabs>

      {tab === "overview" ? <PromotionOverview promotion={current} data={data} /> : null}
      {tab === "eligibility" ? (
        <EligibilityEditor
          key={`${current.code}-${current.updatedAt}`}
          promotion={current}
          data={data}
          onSaved={refresh}
        />
      ) : null}
      {tab === "redemptions" ? (
        <Panel
          title="Redemptions"
          description="Checkouts that used this code. A code is counted only when the provider confirms payment; abandoned checkouts release their slot after 24 hours."
        >
          {redemptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No checkout has used this code yet.</p>
          ) : (
            <TableCard>
              <Table aria-label="Redemptions">
                <TableHeader>
                  <TableRow>
                    <TableHead>Business</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Discount</TableHead>
                    <TableHead>Started</TableHead>
                    <TableHead>Redeemed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {redemptions.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Link
                          to="/platform/subscriptions/$companyId"
                          params={{ companyId: r.companyId }}
                          className="font-medium hover:text-primary hover:underline"
                        >
                          {r.companyName ?? "Unknown business"}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <StatusBadge
                          status={redemptionStatusBadge[r.status]}
                          label={redemptionStatusLabels[r.status]}
                        />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(r.discountMinor, r.currency)}
                      </TableCell>
                      <TableCell>{formatInstant(r.createdAt)}</TableCell>
                      <TableCell>{r.redeemedAt ? formatInstant(r.redeemedAt) : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </Panel>
      ) : null}
      {tab === "history" ? (
        <Panel title="Change history" description="Who changed this code, when and why.">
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
                    {promotionActionLabels[entry.action] ?? entry.action}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatInstant(entry.at)} · {entry.actor ?? "Unknown user"} · {entry.reason}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      ) : null}

      {editing ? (
        <PromotionFormDialog
          promotion={current}
          data={data}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            toast.success(`${current.code} saved.`);
            await refresh();
          }}
        />
      ) : null}
      {statusOpen && action ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setStatusOpen(false);
          }}
          title={
            action.kind === "suspend" ? `Suspend ${current.code}?` : `Turn on ${current.code}?`
          }
          description={
            action.kind === "suspend"
              ? "Checkouts can no longer use the code. Discounts already given, and checkouts already confirmed by the provider, are unchanged."
              : "Customers can use the code at checkout again, subject to its dates, limits and eligibility."
          }
          confirmLabel={action.kind === "suspend" ? "Suspend" : "Turn on"}
          tone={action.kind === "suspend" ? "destructive" : "default"}
          pending={busy}
          onConfirm={confirmStatus}
        >
          <label className="grid gap-1 text-sm">
            Reason (recorded in the audit log)
            <Input value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
          </label>
          {dialogError ? (
            <p role="alert" className="text-sm text-destructive-ink">
              {dialogError}
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </RecordWorkspace>
  );
}

function PromotionOverview({ promotion, data }: { promotion: Promotion; data: PromotionsData }) {
  const cache = useQueryClient();
  const link = useServerFn(linkProviderCoupon);
  const [provider, setProvider] = useState<"stripe" | "razorpay">("razorpay");
  const [mode, setMode] = useState<"test" | "live">("test");
  const [offerId, setOfferId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!/^[A-Za-z0-9_-]{3,120}$/.test(offerId.trim())) {
      setError("Enter the provider's offer id (letters, digits, - or _).");
      return;
    }
    if (reason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters.");
      return;
    }
    setBusy(true);
    try {
      await link({
        data: {
          code: promotion.code,
          provider,
          mode,
          couponId: offerId.trim(),
          reason: reason.trim(),
        },
      });
      toast.success("Provider offer linked.");
      setOfferId("");
      setReason("");
      await cache.invalidateQueries({ queryKey: ["platform", "promotions"] });
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
      <Panel title="Rules">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Fact label="Discount">{describeDiscount(promotion)}</Fact>
          <Fact label="Billing period">
            {promotion.intervals === "any"
              ? "Monthly and yearly"
              : promotion.intervals === "year"
                ? "Yearly only"
                : "Monthly only"}
          </Fact>
          <Fact label="Uses per customer account">{promotion.perAccountLimit ?? "No limit"}</Fact>
          <Fact label="Total redemptions">{promotion.maxRedemptions ?? "No limit"}</Fact>
          <Fact label="Minimum purchase">
            {promotion.minPurchaseMinor != null
              ? formatMoney(promotion.minPurchaseMinor, promotion.minPurchaseCurrency)
              : "None"}
          </Fact>
          <Fact label="Discount terms">
            {promotion.termsLocked ? "Fixed (code has been used)" : "Editable"}
          </Fact>
        </dl>
      </Panel>
      <Panel
        title="Payment providers"
        description="Stripe coupons are created automatically the first time the code is used. Razorpay offers are created in the Razorpay Dashboard and linked here."
      >
        {promotion.mappings.length === 0 ? (
          <p className="text-sm text-muted-foreground">Not linked at a provider yet.</p>
        ) : (
          <ul className="grid gap-1 text-sm" aria-label="Provider links">
            {promotion.mappings.map((m) => (
              <li key={`${m.provider}-${m.mode}-${m.currency}`}>
                <span className="font-medium capitalize">{m.provider}</span> ({m.mode}
                {m.currency !== "*" ? `, ${m.currency}` : ""}):{" "}
                <span className="font-mono text-xs">{m.couponId}</span>
              </li>
            ))}
          </ul>
        )}
        {data.canManage ? (
          <form
            className="grid gap-3 rounded-xl border p-3 text-sm sm:grid-cols-4"
            aria-label="Link a provider offer"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label>
              Provider
              <select
                className={fieldClass}
                value={provider}
                onChange={(e) => setProvider(e.target.value as "stripe" | "razorpay")}
              >
                <option value="razorpay">Razorpay</option>
                <option value="stripe">Stripe</option>
              </select>
            </label>
            <label>
              Mode
              <select
                className={fieldClass}
                value={mode}
                onChange={(e) => setMode(e.target.value as "test" | "live")}
              >
                <option value="test">Test</option>
                <option value="live">Live</option>
              </select>
            </label>
            <label className="sm:col-span-2">
              Provider offer id
              <Input
                className="mt-1 font-mono"
                value={offerId}
                maxLength={120}
                onChange={(e) => setOfferId(e.target.value)}
              />
            </label>
            <label className="sm:col-span-3">
              Reason for linking
              <Input
                className="mt-1"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <div className="flex items-end">
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? "Linking…" : "Link offer"}
              </Button>
            </div>
            {error ? (
              <p role="alert" className="text-destructive-ink sm:col-span-4">
                {error}
              </p>
            ) : null}
          </form>
        ) : null}
      </Panel>
    </div>
  );
}

function EligibilityEditor({
  promotion,
  data,
  onSaved,
}: {
  promotion: Promotion;
  data: PromotionsData;
  onSaved: () => Promise<unknown>;
}) {
  const save = useServerFn(setPromotionEligibility);
  const find = useServerFn(findBusinesses);
  const [industries, setIndustries] = useState<string[]>(promotion.industries ?? []);
  const [companies, setCompanies] = useState(promotion.companies);
  const [term, setTerm] = useState("");
  const [matches, setMatches] = useState<BusinessMatch[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    setError(null);
    if (term.trim().length < 2) {
      setError("Enter at least 2 characters of the business name.");
      return;
    }
    setSearching(true);
    try {
      setMatches(await find({ data: { query: term.trim() } }));
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setSearching(false);
    }
  }

  async function submit() {
    setError(null);
    if (reason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters.");
      return;
    }
    setBusy(true);
    try {
      await save({
        data: {
          code: promotion.code,
          industries,
          companyIds: companies.map((c) => c.id),
          reason: reason.trim(),
        },
      });
      toast.success("Eligibility saved. Checkout uses the new rules immediately.");
      setReason("");
      await onSaved();
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  const readOnly = !data.canManage;
  return (
    <form
      className="grid gap-6"
      aria-label="Eligibility"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Panel
        title="Industries"
        description="Only businesses in the ticked industries can use the code. None ticked means every industry."
      >
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border p-3 text-sm">
          {data.industries.map((i) => (
            <label key={i.code} className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={readOnly}
                checked={industries.includes(i.code)}
                onChange={() =>
                  setIndustries(
                    industries.includes(i.code)
                      ? industries.filter((x) => x !== i.code)
                      : [...industries, i.code],
                  )
                }
              />
              {i.name}
            </label>
          ))}
        </div>
      </Panel>
      <Panel
        title="Named businesses"
        description="When any business is listed, only those businesses can use the code."
      >
        {companies.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Any business (subject to the rules above).
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label="Named businesses">
            {companies.map((c) => (
              <li
                key={c.id}
                className="inline-flex items-center gap-1 rounded-full border bg-card px-3 py-1 text-sm"
              >
                {c.name}
                {!readOnly ? (
                  <button
                    type="button"
                    aria-label={`Remove ${c.name}`}
                    className="rounded-full p-0.5 hover:bg-muted"
                    onClick={() => setCompanies(companies.filter((x) => x.id !== c.id))}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {!readOnly ? (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-56 flex-1 text-sm">
                Find a business
                <Input
                  className="mt-1"
                  value={term}
                  maxLength={80}
                  placeholder="Business name or id"
                  onChange={(e) => setTerm(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void search();
                    }
                  }}
                />
              </label>
              <Button
                type="button"
                variant="secondary"
                disabled={searching}
                onClick={() => void search()}
              >
                {searching ? "Searching…" : "Search"}
              </Button>
            </div>
            {matches ? (
              matches.length === 0 ? (
                <p className="text-sm text-muted-foreground">No business matches.</p>
              ) : (
                <ul className="grid gap-1 text-sm" aria-label="Matching businesses">
                  {matches.map((m) => {
                    const added = companies.some((c) => c.id === m.id);
                    return (
                      <li key={m.id} className="flex items-center justify-between gap-2">
                        <span>
                          {m.name}{" "}
                          <span className="text-xs text-muted-foreground">
                            {m.countryCode}
                            {m.isDemo ? " · demo" : ""}
                          </span>
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={added}
                          aria-label={`Add ${m.name}`}
                          onClick={() => setCompanies([...companies, { id: m.id, name: m.name }])}
                        >
                          {added ? "Added" : "Add"}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )
            ) : null}
          </div>
        ) : null}
      </Panel>
      {!readOnly ? (
        <div className="grid gap-2 sm:max-w-xl">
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
          <div>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save eligibility"}
            </Button>
          </div>
        </div>
      ) : error ? (
        <p role="alert" className="text-sm text-destructive-ink">
          {error}
        </p>
      ) : null}
    </form>
  );
}
