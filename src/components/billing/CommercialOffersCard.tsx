import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useNavigate } from "@tanstack/react-router";
import { BadgePercent, Check, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useCanDo } from "@/hooks/use-can";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  daysLeft,
  describeFeatureChange,
  offerCheckoutSearch,
  offerStatusBadge,
  offerStatusLabels,
  openOffer,
  type CommercialOffer,
} from "@/lib/billing/commercial-offers";
import { decideCommercialOffer, getCompanyOffers } from "@/lib/billing/commercial-offers.functions";
import { formatDay, formatMoney } from "@/lib/platform/subscription-format";

const per = (interval: string | null | undefined) => (interval === "year" ? "year" : "month");

/**
 * An offer StreakBooks prepared for this business. Billing administrators review the current and
 * proposed price and the feature changes, then accept or decline. Accepting opens the normal
 * subscription flow; the change happens only after the payment provider confirms it.
 */
export function CommercialOffersCard({ companyId }: { companyId: string }) {
  const canManage = useCanDo("billing.manage");
  const cache = useQueryClient();
  const navigate = useNavigate();
  const load = useServerFn(getCompanyOffers);
  const decide = useServerFn(decideCommercialOffer);
  const query = useQuery({
    queryKey: ["billing-offers", companyId],
    queryFn: () => load({ data: { companyId } }),
    enabled: canManage,
    retry: false,
  });
  const [deciding, setDeciding] = useState<"accept" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canManage) return null;
  if (query.isError) {
    return <QueryErrorState queries={[query]} title="Could not load offers for this business" />;
  }
  const data = query.data;
  const offer = data ? openOffer(data.offers) : null;
  if (!data || !offer) return null;
  const current: CommercialOffer = offer;

  function goToCheckout() {
    void navigate({ to: "/settings", search: offerCheckoutSearch(current) });
  }

  async function confirm() {
    if (!deciding) return;
    setBusy(true);
    setError(null);
    try {
      await decide({ data: { id: current.id, decision: deciding, note: note.trim() } });
      await cache.invalidateQueries({ queryKey: ["billing-offers", companyId] });
      setDeciding(null);
      if (deciding === "accept") {
        toast.success("Offer accepted. Complete the payment step to apply it.");
        goToCheckout();
      } else {
        toast.message("Offer declined. Your subscription is unchanged.");
      }
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setBusy(false);
    }
  }

  const proposed = current.proposed;
  const discount = proposed?.coupon?.discountMinor ?? 0;
  const changes = current.featureChanges ?? [];
  const pending = current.status === "pending";

  return (
    <section
      aria-labelledby="offer-heading"
      className="rounded-xl border border-primary/30 bg-card p-5 shadow-sm"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-primary/10 p-2 text-primary" aria-hidden>
            <BadgePercent className="size-5" />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Offer from StreakBooks
            </p>
            <h2 id="offer-heading" className="text-lg font-semibold">
              {current.title}
            </h2>
            {current.message ? (
              <p className="mt-1 max-w-2xl whitespace-pre-line text-sm text-muted-foreground">
                {current.message}
              </p>
            ) : null}
          </div>
        </div>
        <div className="text-right">
          <StatusBadge
            status={offerStatusBadge[current.status]}
            label={offerStatusLabels[current.status]}
          />
          {pending ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Expires {formatDay(current.expiresAt)} ({daysLeft(current.expiresAt)} days left)
            </p>
          ) : null}
        </div>
      </header>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2" aria-label="Price comparison">
        <div className="rounded-lg border bg-muted/30 p-3">
          <dt className="text-xs font-medium text-muted-foreground">Now</dt>
          <dd className="mt-1">
            <span className="font-medium">{data.current?.planName ?? "No plan"}</span>
            <span className="block text-sm tabular-nums text-muted-foreground">
              {data.current?.amountMinor != null
                ? `${formatMoney(data.current.amountMinor, data.current.currency)} per ${per(data.current.interval)}`
                : data.current?.status === "trialing"
                  ? "Free trial"
                  : "—"}
            </span>
          </dd>
        </div>
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <dt className="text-xs font-medium text-muted-foreground">With this offer</dt>
          <dd className="mt-1">
            <span className="font-medium">{current.planName ?? current.planCode}</span>
            {proposed ? (
              <span className="block text-sm tabular-nums">
                {formatMoney(proposed.amountMinor, proposed.currency)} per {per(proposed.interval)}
                {discount > 0 ? (
                  <span className="block text-primary">
                    {formatMoney(discount, proposed.currency)} off with {proposed.coupon?.code}
                    {proposed.coupon?.durationType === "once"
                      ? " (first payment)"
                      : proposed.coupon?.durationType === "repeating"
                        ? ` (for ${proposed.coupon.durationMonths} months)`
                        : " (every payment)"}
                  </span>
                ) : null}
                <span className="block text-muted-foreground">
                  First payment {formatMoney(proposed.totalMinor, proposed.currency)}
                  {proposed.tax ? ` including ${proposed.tax.label}` : ""}
                </span>
              </span>
            ) : (
              <span className="block text-sm text-destructive-ink">
                {current.unavailableReason ?? "This plan is not available right now."}
              </span>
            )}
          </dd>
        </div>
      </dl>

      {changes.length > 0 ? (
        <div className="mt-4">
          <h3 className="text-sm font-semibold">What changes</h3>
          <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2" aria-label="Feature changes">
            {changes.map((c) => (
              <li key={c.featureKey} className="flex items-start gap-2">
                {c.change === "added" ? (
                  <Plus className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                ) : c.change === "removed" ? (
                  <Minus className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                ) : (
                  <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
                {describeFeatureChange(c)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-4 text-xs text-muted-foreground">
        Accepting doesn&apos;t charge you. You confirm payment with your payment provider in the
        next step, and the change applies only after the provider confirms it. Upgrades on an
        existing paid plan are prorated; downgrades apply at renewal.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {pending ? (
          <>
            <Button
              type="button"
              disabled={!current.available}
              onClick={() => {
                setNote("");
                setError(null);
                setDeciding("accept");
              }}
            >
              Review and accept
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setNote("");
                setError(null);
                setDeciding("reject");
              }}
            >
              Decline
            </Button>
          </>
        ) : (
          <Button type="button" onClick={goToCheckout} disabled={!current.available}>
            Continue to payment
          </Button>
        )}
      </div>

      {deciding ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeciding(null);
          }}
          title={deciding === "accept" ? "Accept this offer?" : "Decline this offer?"}
          description={
            deciding === "accept"
              ? `You authorise moving to ${current.planName ?? current.planCode}. Nothing changes until you complete payment and your payment provider confirms it.`
              : "Your subscription stays as it is. StreakBooks will see that you declined."
          }
          confirmLabel={deciding === "accept" ? "Accept and continue" : "Decline offer"}
          tone={deciding === "reject" ? "destructive" : "default"}
          pending={busy}
          onConfirm={confirm}
        >
          <label className="grid gap-1 text-sm">
            Note to StreakBooks (optional)
            <Textarea
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {error ? (
            <p role="alert" className="text-sm text-destructive-ink">
              {error}
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
