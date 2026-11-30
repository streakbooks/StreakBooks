/**
 * Platform staff subscription commerce. Each action is authorised and recorded by a platform RPC
 * (billing.manage, MFA, live session, reason, audit). Provider subscriptions are only changed at
 * Stripe or Razorpay, through the same provider helpers the customer flow uses; the database
 * marks the change confirmed only after the provider accepts it.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  cancelAtProviderFor,
  reverseAtProviderFor,
} from "@/lib/billing/subscription-lifecycle.functions";
import {
  platformCancelInput,
  platformPlanChangeInput,
  platformReasonInput,
  type PlatformCancelResult,
  type PlatformPlanChangeResult,
} from "@/lib/billing/platform-commerce";

type RpcClient = {
  rpc: (
    fn: never,
    args?: never,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

async function callRpc<T>(client: unknown, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (client as RpcClient).rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  if (data == null) throw new Error("Empty platform response.");
  return data as T;
}

export const platformCancelSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => platformCancelInput.parse(v))
  .handler(async ({ context, data }): Promise<PlatformCancelResult> => {
    const recorded = await callRpc<{
      requestId: string;
      effectiveAt: string;
      status: "pending_provider" | "scheduled" | "effective";
      provider: "stripe" | "razorpay" | null;
      reversible: boolean;
    }>(context.supabase, "platform_cancel_subscription", {
      _company_id: data.companyId,
      _timing: data.timing,
      _reason: data.reason,
    });
    if (recorded.status !== "pending_provider") {
      return {
        status: recorded.status,
        effectiveAt: recorded.effectiveAt,
        provider: null,
        reversible: recorded.reversible,
      };
    }
    // Throws (and marks the request failed) when the provider refuses.
    const confirmed = await cancelAtProviderFor(data.companyId, {
      requestId: recorded.requestId,
      effectiveAt: recorded.effectiveAt,
    });
    return {
      status: confirmed.status,
      effectiveAt: confirmed.effectiveAt,
      provider: recorded.provider,
      reversible: recorded.reversible,
    };
  });

export const platformReverseCancellation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => platformReasonInput.parse(v))
  .handler(async ({ context, data }) => {
    const result = await callRpc<{ requestId: string; status: "reversed" | "needs_provider" }>(
      context.supabase,
      "platform_reverse_cancellation",
      { _company_id: data.companyId, _reason: data.reason },
    );
    if (result.status === "needs_provider") {
      await reverseAtProviderFor(data.companyId, result.requestId, context.userId);
    }
    return { status: "reversed" as const };
  });

export const platformChangeTrialPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => platformPlanChangeInput.parse(v))
  .handler(async ({ context, data }) =>
    callRpc<PlatformPlanChangeResult>(context.supabase, "platform_change_trial_plan", {
      _company_id: data.companyId,
      _plan_code: data.planCode,
      _interval: data.interval,
      _reason: data.reason,
    }),
  );
