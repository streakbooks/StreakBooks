/**
 * Plans and pricing server functions. platform_upsert_plan checks billing.manage, MFA, a live
 * session and a reason, and audits; price and feature changes reuse the existing versioned paths.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { planCreateInput, planEditInput, type PlanCatalogue } from "./plan-catalogue";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty platform response.");
  return result.data as T;
}

export const getPlanCatalogue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    unwrap<PlanCatalogue>(await context.supabase.rpc("platform_plan_catalogue" as never)),
  );

export const createPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => planCreateInput.parse(v))
  .handler(async ({ context, data }) => {
    const { reason, ...payload } = data;
    return unwrap<{ code: string; created: true; versionId: string; status: string }>(
      await context.supabase.rpc(
        "platform_upsert_plan" as never,
        { _payload: payload, _reason: reason } as never,
      ),
    );
  });

export const updatePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => planEditInput.parse(v))
  .handler(async ({ context, data }) => {
    const { reason, ...payload } = data;
    return unwrap<{ code: string; created: false }>(
      await context.supabase.rpc(
        "platform_upsert_plan" as never,
        { _payload: payload, _reason: reason } as never,
      ),
    );
  });
