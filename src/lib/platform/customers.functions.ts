/**
 * Platform customer management and overview insights. Read only; the database checks platform
 * permissions, MFA and a live session, and withholds fields the caller may not see.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  customerStatuses,
  type CustomerDirectory,
  type CustomerProfile,
  type OverviewInsights,
} from "./customers";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty platform response.");
  return result.data as T;
}

const code = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
const directoryInput = z
  .object({
    q: z.string().trim().max(80).nullable(),
    status: z.enum(customerStatuses).nullable(),
    industry: code.nullable(),
    plan: code.nullable(),
    page: z.number().int().min(0).max(10_000),
  })
  .strict();

export const getOverviewInsights = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    unwrap<OverviewInsights>(await context.supabase.rpc("platform_overview_insights" as never)),
  );

export const getCustomerDirectory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => directoryInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<CustomerDirectory>(
      await context.supabase.rpc(
        "platform_customer_directory" as never,
        {
          _search: data.q,
          _status: data.status,
          _industry: data.industry,
          _plan: data.plan,
          _page: data.page,
        } as never,
      ),
    ),
  );

export const getCustomerProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => z.object({ companyId: z.string().uuid() }).strict().parse(v))
  .handler(async ({ context, data }) =>
    unwrap<CustomerProfile>(
      await context.supabase.rpc(
        "platform_customer_profile" as never,
        { _company_id: data.companyId } as never,
      ),
    ),
  );
