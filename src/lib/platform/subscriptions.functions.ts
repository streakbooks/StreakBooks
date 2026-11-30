/**
 * Read functions for the platform subscription console. Lifecycle actions reuse
 * the existing authorised server functions in src/lib/billing/*.functions.ts.
 * The database enforces platform permission, MFA and a live session.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  subscriptionListInput,
  type SubscriptionHistory,
  type SubscriptionList,
} from "./subscriptions";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty platform response.");
  return result.data as T;
}

export const listPlatformSubscriptions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => subscriptionListInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<SubscriptionList>(
      await context.supabase.rpc(
        "platform_subscription_list" as never,
        {
          _search: data.search,
          _status: data.status,
          _plan: data.plan,
          _provider: data.provider,
          _sort: data.sort,
          _dir: data.dir,
          _page: data.page,
        } as never,
      ),
    ),
  );

export const getPlatformSubscriptionHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => z.object({ companyId: z.string().uuid() }).strict().parse(v))
  .handler(async ({ context, data }) =>
    unwrap<SubscriptionHistory>(
      await context.supabase.rpc(
        "platform_subscription_history" as never,
        { _company_id: data.companyId } as never,
      ),
    ),
  );
