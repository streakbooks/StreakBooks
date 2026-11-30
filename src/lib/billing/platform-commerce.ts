import { z } from "zod";

const companyId = z.string().uuid();
const reason = z.string().trim().min(3).max(1000);

export const platformReasonInput = z.object({ companyId, reason }).strict();
export const platformCancelInput = z
  .object({ companyId, reason, timing: z.enum(["period_end", "now"]) })
  .strict();
export const platformPlanChangeInput = z
  .object({
    companyId,
    reason,
    planCode: z.string().regex(/^[a-z0-9_]{2,64}$/),
    interval: z.enum(["month", "year"]),
  })
  .strict();

export type PlatformCancelResult = {
  status: "scheduled" | "effective";
  effectiveAt: string;
  provider: "stripe" | "razorpay" | null;
  reversible: boolean;
};

export type PlatformPlanChangeResult = {
  planCode: string;
  planName: string;
  interval: "month" | "year";
  currency: string;
  amountMinor: number;
  trialEndsAt: string | null;
};

export type CancellationSubject = {
  status: string;
  provider: string;
  providerSubscriptionId: string | null;
  cancelAtPeriodEnd: boolean | null;
};

/**
 * Mirrors billing.cancellation_eligibility: what the console may offer. The database decides.
 * - no-card trials and active subscriptions: now or at period end;
 * - Stripe/Razorpay: at period end only, once the provider has confirmed the subscription.
 */
export function cancellationOptions(sub: CancellationSubject | null): ("now" | "period_end")[] {
  if (!sub || sub.cancelAtPeriodEnd) return [];
  if (!["trialing", "active", "past_due"].includes(sub.status)) return [];
  if (sub.provider === "stripe" || sub.provider === "razorpay") {
    return sub.providerSubscriptionId ? ["period_end"] : [];
  }
  return ["period_end", "now"];
}

/** Razorpay cannot undo a cancellation; Stripe and no-card subscriptions can until it takes effect. */
export function canWithdrawCancellation(sub: CancellationSubject | null): boolean {
  return !!sub && !!sub.cancelAtPeriodEnd && sub.provider !== "razorpay";
}
