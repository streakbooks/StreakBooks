import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  endPlatformCompanyTrial,
  extendPlatformCompanyTrial,
  grantPlatformSubscriptionAccess,
  revokePlatformSubscriptionAccess,
  setPlatformEntitlementLimit,
} from "@/lib/billing/subscription-admin.functions";
import {
  pauseSubscription,
  resumeSubscription,
} from "@/lib/billing/subscription-lifecycle.functions";
import { formatDay } from "@/lib/platform/subscription-format";
import type { SubscriptionAction } from "@/lib/platform/subscriptions";

const fieldClass =
  "mt-1 flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const copy: Record<
  SubscriptionAction,
  { title: string; description: string; confirm: string; destructive?: boolean }
> = {
  "extend-trial": {
    title: "Extend trial",
    description:
      "Moves the no-card trial end date. The customer keeps trial access until the new date.",
    confirm: "Extend trial",
  },
  "start-trial": {
    title: "Start a new trial",
    description:
      "Restarts a no-card trial on the current plan. The subscription becomes a trial until the new end date.",
    confirm: "Start trial",
  },
  "end-trial": {
    title: "End trial now",
    description:
      "The trial expires immediately and paid features stop until the customer subscribes. This cannot be undone, but you can start a new trial later.",
    confirm: "End trial",
    destructive: true,
  },
  suspend: {
    title: "Suspend subscription",
    description:
      "Suspends this no-card subscription. Card and mandate subscriptions must be paused at Stripe or Razorpay instead. You can reactivate it later.",
    confirm: "Suspend",
    destructive: true,
  },
  reactivate: {
    title: "Reactivate subscription",
    description:
      "Restores the status the subscription had before it was suspended. A trial that ended while suspended becomes expired.",
    confirm: "Reactivate",
  },
  "grant-complimentary": {
    title: "Grant complimentary access",
    description:
      "Gives the customer a plan without payment until the end date, or for life. It does not cancel any provider subscription.",
    confirm: "Grant access",
  },
  "revoke-complimentary": {
    title: "Revoke complimentary access",
    description:
      "Ends the active complimentary grant now. The customer falls back to their own subscription.",
    confirm: "Revoke access",
    destructive: true,
  },
  "set-limit": {
    title: "Override a usage limit",
    description:
      "Sets a customer-specific numeric limit for one feature. It takes precedence over the plan limit until it expires.",
    confirm: "Save limit",
  },
};

function endOfDayIso(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const value = new Date(`${day}T23:59:59`);
  return Number.isNaN(value.getTime()) ? null : value.toISOString();
}

export type ActionResult = { message: string };

/**
 * One confirmation dialog for every subscription action. Each submits to the
 * existing authorised server function; the dialog stays open and shows the
 * server's error when a call fails, and only reports success the server returned.
 */
export function SubscriptionActionDialog({
  action,
  companyId,
  companyName,
  currentPlanCode,
  plans,
  features,
  paidOverlap,
  onClose,
  onDone,
}: {
  action: SubscriptionAction | null;
  companyId: string;
  companyName: string;
  currentPlanCode: string | null;
  plans: { code: string; name: string }[];
  features: { key: string; label: string }[];
  paidOverlap: boolean;
  onClose: () => void;
  onDone: (result: ActionResult) => void;
}) {
  const extend = useServerFn(extendPlatformCompanyTrial);
  const endTrial = useServerFn(endPlatformCompanyTrial);
  const grant = useServerFn(grantPlatformSubscriptionAccess);
  const revoke = useServerFn(revokePlatformSubscriptionAccess);
  const setLimit = useServerFn(setPlatformEntitlementLimit);
  const pause = useServerFn(pauseSubscription);
  const resume = useServerFn(resumeSubscription);

  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [days, setDays] = useState("14");
  const [endDate, setEndDate] = useState("");
  const [lifetime, setLifetime] = useState(false);
  const [planCode, setPlanCode] = useState(currentPlanCode ?? plans[0]?.code ?? "");
  const [acknowledge, setAcknowledge] = useState(false);
  const [feature, setFeature] = useState(features[0]?.key ?? "");
  const [limit, setLimitValue] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!action) return null;
  const current: SubscriptionAction = action;
  const text = copy[current];

  function validate(): string | null {
    if (reason.trim().length < 3) return "Enter a reason of at least 3 characters.";
    if (current === "extend-trial" || current === "start-trial") {
      if (!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 366) {
        return "Enter between 1 and 366 days.";
      }
    }
    if (current === "grant-complimentary") {
      if (!planCode) return "Choose a plan.";
      if (!lifetime && !endOfDayIso(endDate)) return "Choose an end date or make it lifetime.";
      if (!lifetime && (endOfDayIso(endDate) ?? "") <= new Date().toISOString()) {
        return "The end date must be in the future.";
      }
      if (paidOverlap && !acknowledge) {
        return "Confirm that the provider subscription keeps charging separately.";
      }
    }
    if (current === "set-limit") {
      if (!feature) return "Choose a feature.";
      if (!/^\d+$/.test(limit)) return "Enter the limit as a whole number.";
      if (endDate && !endOfDayIso(endDate)) return "Enter a valid expiry date.";
    }
    return null;
  }

  async function submit() {
    const problem = validate();
    if (problem) {
      setError(problem);
      return;
    }
    setPending(true);
    setError(null);
    const why = reason.trim();
    try {
      let message = "";
      switch (current) {
        case "extend-trial":
        case "start-trial": {
          const result = await extend({
            data: { companyId, extraDays: Number(days), newEndsAt: null, reason: why, notes },
          });
          message = `Trial now ends ${formatDay(result.trialEndsAt)}.`;
          break;
        }
        case "end-trial":
          await endTrial({ data: { companyId, reason: why } });
          message = "Trial ended. The subscription is now expired.";
          break;
        case "suspend": {
          await pause({ data: { companyId, reason: why } });
          message = "Subscription suspended.";
          break;
        }
        case "reactivate": {
          await resume({ data: { companyId, reason: why } });
          message = "Subscription reactivated.";
          break;
        }
        case "grant-complimentary": {
          await grant({
            data: {
              companyId,
              planCode,
              endsAt: lifetime ? null : endOfDayIso(endDate),
              lifetime,
              reason: why,
              notes,
              acknowledgePaidOverlap: paidOverlap && acknowledge,
            },
          });
          message = lifetime
            ? `Lifetime complimentary access granted on ${planCode}.`
            : `Complimentary access granted on ${planCode} until ${formatDay(endOfDayIso(endDate))}.`;
          break;
        }
        case "revoke-complimentary":
          await revoke({ data: { companyId, reason: why } });
          message = "Complimentary access revoked.";
          break;
        case "set-limit":
          await setLimit({
            data: {
              companyId,
              feature,
              limitValue: Number(limit),
              expiresAt: endDate ? endOfDayIso(endDate) : null,
              reason: why,
              notes,
            },
          });
          message = `Limit for ${features.find((f) => f.key === feature)?.label ?? feature} set to ${limit}.`;
          break;
      }
      onDone({ message });
    } catch (failure) {
      setError(friendlyAuthError(failure));
    } finally {
      setPending(false);
    }
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`${text.title} · ${companyName}`}
      description={text.description}
      confirmLabel={text.confirm}
      tone={text.destructive ? "destructive" : "default"}
      pending={pending}
      onConfirm={submit}
    >
      <div className="grid gap-3 text-sm">
        {current === "extend-trial" || current === "start-trial" ? (
          <label>
            {current === "start-trial" ? "Trial length (days)" : "Add days"}
            <Input
              className="mt-1"
              inputMode="numeric"
              pattern="[0-9]+"
              value={days}
              onChange={(event) => setDays(event.target.value.trim())}
            />
          </label>
        ) : null}
        {current === "grant-complimentary" ? (
          <>
            <label>
              Plan
              <select
                className={fieldClass}
                value={planCode}
                onChange={(event) => setPlanCode(event.target.value)}
              >
                {/* lookup-fixed-enum: Active plan catalogue returned with the subscription record. */}
                {plans.map((plan) => (
                  <option key={plan.code} value={plan.code}>
                    {plan.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={lifetime}
                onChange={(event) => setLifetime(event.target.checked)}
              />
              Lifetime access (no end date)
            </label>
            {!lifetime ? (
              <label>
                Access ends on
                <Input
                  className="mt-1"
                  type="date"
                  min={today}
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                />
              </label>
            ) : null}
            {paidOverlap ? (
              <label className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-soft p-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={acknowledge}
                  onChange={(event) => setAcknowledge(event.target.checked)}
                />
                <span>
                  This customer has a paid Stripe or Razorpay subscription. Granting access does not
                  cancel it, and the provider keeps charging until it is cancelled there.
                </span>
              </label>
            ) : null}
          </>
        ) : null}
        {current === "set-limit" ? (
          <>
            <label>
              Feature
              <select
                className={fieldClass}
                value={feature}
                onChange={(event) => setFeature(event.target.value)}
              >
                {/* lookup-fixed-enum: Feature catalogue returned with the subscription record. */}
                {features.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Limit
              <Input
                className="mt-1"
                inputMode="numeric"
                pattern="[0-9]+"
                value={limit}
                onChange={(event) => setLimitValue(event.target.value.trim())}
              />
            </label>
            <label>
              Expires on (optional)
              <Input
                className="mt-1"
                type="date"
                min={today}
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
              />
            </label>
          </>
        ) : null}
        <label>
          Reason (recorded in the audit log)
          <Input
            className="mt-1"
            value={reason}
            maxLength={500}
            required
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        {current !== "suspend" &&
        current !== "reactivate" &&
        current !== "end-trial" &&
        current !== "revoke-complimentary" ? (
          <label>
            Internal notes (optional)
            <Textarea
              className="mt-1"
              rows={2}
              maxLength={2000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive-soft p-2 text-destructive-ink"
          >
            {error}
          </p>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
