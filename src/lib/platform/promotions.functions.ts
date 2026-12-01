/**
 * Promotions server functions. The platform RPCs check permission (billing.view /
 * billing.manage), MFA, a live session, a reason and rate limits, and write the platform audit.
 * Codes are created and edited through the existing platform_save_coupon path.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  findBusinessesInput,
  promotionEligibilityInput,
  promotionStatusInput,
  type BusinessMatch,
  type PromotionsData,
} from "./promotions";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty platform response.");
  return result.data as T;
}

export const getPromotions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    unwrap<PromotionsData>(await context.supabase.rpc("platform_promotions" as never)),
  );

export const setPromotionStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => promotionStatusInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ code: string; active: boolean }>(
      await context.supabase.rpc(
        "platform_set_coupon_status" as never,
        { _code: data.code, _active: data.active, _reason: data.reason } as never,
      ),
    ),
  );

export const setPromotionEligibility = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => promotionEligibilityInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ code: string }>(
      await context.supabase.rpc(
        "platform_set_coupon_eligibility" as never,
        {
          _code: data.code,
          _industries: data.industries,
          _company_ids: data.companyIds,
          _reason: data.reason,
        } as never,
      ),
    ),
  );

export const findBusinesses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => findBusinessesInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<BusinessMatch[]>(
      await context.supabase.rpc(
        "platform_find_businesses" as never,
        { _query: data.query } as never,
      ),
    ),
  );
