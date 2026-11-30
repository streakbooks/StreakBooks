/**
 * Commercial offer server functions. Customer functions require billing.manage on the business;
 * platform functions require billing.manage / subscriptions.view with MFA and a live session.
 * All checks run in the database; these only forward validated input.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  companyOffersInput,
  createOfferInput,
  decideOfferInput,
  withdrawOfferInput,
  type CommercialOffer,
  type CustomerOffers,
  type StaffOffers,
} from "./commercial-offers";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty billing response.");
  return result.data as T;
}

export const getCompanyOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => companyOffersInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<CustomerOffers>(
      await context.supabase.rpc(
        "billing_company_offers" as never,
        { _company_id: data.companyId } as never,
      ),
    ),
  );

export const decideCommercialOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => decideOfferInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<CommercialOffer>(
      await context.supabase.rpc(
        "billing_decide_commercial_offer" as never,
        { _id: data.id, _decision: data.decision, _note: data.note } as never,
      ),
    ),
  );

export const getStaffCompanyOffers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => companyOffersInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<StaffOffers>(
      await context.supabase.rpc(
        "platform_company_offers" as never,
        { _company_id: data.companyId } as never,
      ),
    ),
  );

export const createCommercialOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => createOfferInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<CommercialOffer>(
      await context.supabase.rpc(
        "platform_create_commercial_offer" as never,
        {
          _company_id: data.companyId,
          _plan_code: data.planCode,
          _interval: data.interval,
          _offer_code: data.offerCode,
          _title: data.title,
          _message: data.message,
          _expires_at: data.expiresAt,
          _reason: data.reason,
        } as never,
      ),
    ),
  );

export const withdrawCommercialOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => withdrawOfferInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<CommercialOffer>(
      await context.supabase.rpc(
        "platform_withdraw_commercial_offer" as never,
        { _id: data.id, _reason: data.reason } as never,
      ),
    ),
  );
