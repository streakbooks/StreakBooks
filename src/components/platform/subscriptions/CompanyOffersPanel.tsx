import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { EmptyState, LoadingState } from "@/components/common/states";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Panel } from "@/components/platform/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  createOfferInput,
  expiryFromDay,
  offerStatusBadge,
  offerStatusStaffLabels,
  openOffer,
  type CommercialOffer,
} from "@/lib/billing/commercial-offers";
import {
  createCommercialOffer,
  getStaffCompanyOffers,
  withdrawCommercialOffer,
} from "@/lib/billing/commercial-offers.functions";
import { formatDay, formatInstant } from "@/lib/platform/subscription-format";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Offers staff prepare for one business. The customer's billing administrator accepts or declines
 * in Settings → Subscription and completes payment with the provider; the offer completes only
 * when the provider-confirmed subscription matches it.
 */
export function CompanyOffersPanel({
  companyId,
  companyName,
  canView,
}: {
  companyId: string;
  companyName: string;
  canView: boolean;
}) {
  const cache = useQueryClient();
  const load = useServerFn(getStaffCompanyOffers);
  const create = useServerFn(createCommercialOffer);
  const withdraw = useServerFn(withdrawCommercialOffer);
  const query = useQuery({
    queryKey: ["platform", "subscription", companyId, "offers"],
    queryFn: () => load({ data: { companyId } }),
    enabled: canView,
    retry: false,
  });
  const [creating, setCreating] = useState(false);
  const [withdrawing, setWithdrawing] = useState<CommercialOffer | null>(null);
  const [plan, setPlan] = useState("");
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [expires, setExpires] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canView) {
    return (
      <EmptyState
        compact
        title="Offers are not available to your role"
        description="Ask a platform owner for subscription access."
      />
    );
  }
  if (query.isError) return <QueryErrorState queries={[query]} title="Could not load offers" />;
  const data = query.data;
  if (!data) return <LoadingState rows={3} />;
  const open = openOffer(data.offers);

  function startCreate() {
    const inTwoWeeks = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    setPlan(data?.plans[0]?.code ?? "");
    setInterval("month");
    setCode("");
    setTitle("");
    setMessage("");
    setExpires(inTwoWeeks);
    setReason("");
    setError(null);
    setCreating(true);
  }

  async function refresh() {
    await cache.invalidateQueries({ queryKey: ["platform", "subscription", companyId] });
  }

  async function submitCreate() {
    setError(null);
    const expiresAt = expiryFromDay(expires);
    if (!expiresAt) {
      setError("Choose an expiry date.");
      return;
    }
    const parsed = createOfferInput.safeParse({
      companyId,
      planCode: plan,
      interval,
      offerCode: code || null,
      title,
      message,
      expiresAt,
      reason,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the offer.");
      return;
    }
    setBusy(true);
    try {
      await create({ data: parsed.data });
      toast.success(`Offer sent to ${companyName}'s billing administrators.`);
      setCreating(false);
      await refresh();
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function submitWithdraw() {
    if (!withdrawing) return;
    if (reason.trim().length < 3) {
      setError("Enter a reason of at least 3 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await withdraw({ data: { id: withdrawing.id, reason: reason.trim() } });
      toast.success("Offer withdrawn.");
      setWithdrawing(null);
      await refresh();
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Commercial offers"
      description="Prepare a plan change for this business. Its billing administrators accept or decline in Settings, then pay through the payment provider. The change applies only after the provider confirms payment."
      actions={
        data.canManage ? (
          <Button
            type="button"
            size="sm"
            disabled={!!open || data.plans.length === 0}
            title={
              open
                ? "Withdraw the open offer first"
                : data.plans.length === 0
                  ? "No plan is on sale"
                  : undefined
            }
            onClick={startCreate}
          >
            Prepare an offer
          </Button>
        ) : undefined
      }
    >
      {data.offers.length === 0 ? (
        <EmptyState compact title="No offers" description={`${companyName} has no offers yet.`} />
      ) : (
        <ol className="grid gap-3" aria-label="Offers">
          {data.offers.map((o) => (
            <li key={o.id} className="rounded-xl border bg-card p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{o.title}</p>
                  <p className="text-muted-foreground">
                    {o.planName ?? o.planCode} · {o.interval === "year" ? "Yearly" : "Monthly"}
                    {o.offerCode ? ` · code ${o.offerCode}` : ""}
                  </p>
                </div>
                <StatusBadge
                  status={offerStatusBadge[o.status]}
                  label={offerStatusStaffLabels[o.status]}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Prepared {formatInstant(o.createdAt)} by {o.createdByName ?? "staff"} · expires{" "}
                {formatDay(o.expiresAt)}
                {o.decidedAt
                  ? ` · ${o.status === "rejected" ? "declined" : "accepted"} ${formatInstant(o.decidedAt)}${o.decidedByName ? ` by ${o.decidedByName}` : ""}`
                  : ""}
                {o.completedAt ? ` · completed ${formatInstant(o.completedAt)}` : ""}
                {o.withdrawnAt ? ` · withdrawn ${formatInstant(o.withdrawnAt)}` : ""}
              </p>
              {o.decisionNote ? (
                <p className="mt-1 text-xs">Customer note: {o.decisionNote}</p>
              ) : null}
              {o.withdrawnReason ? (
                <p className="mt-1 text-xs">Withdrawal reason: {o.withdrawnReason}</p>
              ) : null}
              {data.canManage && (o.status === "pending" || o.status === "accepted") ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="mt-2 text-destructive"
                  onClick={() => {
                    setReason("");
                    setError(null);
                    setWithdrawing(o);
                  }}
                >
                  Withdraw offer
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      )}

      {creating ? (
        <ConfirmDialog
          open
          onOpenChange={(v) => {
            if (!v) setCreating(false);
          }}
          title={`Prepare an offer for ${companyName}`}
          description="The customer sees the current and proposed price and the feature changes before deciding. Promo codes apply only to new subscriptions."
          confirmLabel="Send offer"
          pending={busy}
          onConfirm={submitCreate}
        >
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <label>
              Plan
              <select className={fieldClass} value={plan} onChange={(e) => setPlan(e.target.value)}>
                {/* lookup-fixed-enum: plans on sale from platform_company_offers. */}
                {data.plans.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Billing
              <select
                className={fieldClass}
                value={interval}
                onChange={(e) => setInterval(e.target.value as "month" | "year")}
              >
                <option value="month">Monthly</option>
                <option value="year">Yearly</option>
              </select>
            </label>
            <label>
              Promo code (optional)
              <select className={fieldClass} value={code} onChange={(e) => setCode(e.target.value)}>
                <option value="">No code</option>
                {/* lookup-fixed-enum: active codes usable by this business. */}
                {data.promoCodes.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Expires on
              <Input
                className="mt-1"
                type="date"
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
              />
            </label>
            <label className="sm:col-span-2">
              Title shown to the customer
              <Input
                className="mt-1"
                maxLength={120}
                value={title}
                placeholder="Upgrade to Professional with 15% off"
                onChange={(e) => setTitle(e.target.value)}
              />
              <span className="mt-1 block text-xs text-muted-foreground">
                The heading the customer sees on the offer card in Settings → Subscription.
              </span>
            </label>
            <label className="sm:col-span-2">
              Message (optional)
              <Textarea
                className="mt-1"
                rows={3}
                maxLength={2000}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
            <label className="border-t pt-3 sm:col-span-2">
              Reason (recorded in the audit log)
              <Input
                className="mt-1"
                maxLength={1000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <span className="mt-1 block text-xs text-muted-foreground">
                For staff only. The customer never sees this.
              </span>
            </label>
            {error ? (
              <p role="alert" className="text-destructive-ink sm:col-span-2">
                {error}
              </p>
            ) : null}
          </div>
        </ConfirmDialog>
      ) : null}

      {withdrawing ? (
        <ConfirmDialog
          open
          onOpenChange={(v) => {
            if (!v) setWithdrawing(null);
          }}
          title="Withdraw this offer?"
          description="The customer can no longer accept it. A payment the provider has already confirmed is not reversed."
          confirmLabel="Withdraw offer"
          tone="destructive"
          pending={busy}
          onConfirm={submitWithdraw}
        >
          <label className="grid gap-1 text-sm">
            Reason (recorded in the audit log)
            <Input value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
          </label>
          {error ? (
            <p role="alert" className="text-sm text-destructive-ink">
              {error}
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </Panel>
  );
}
