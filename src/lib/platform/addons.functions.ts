/**
 * Add-on server functions. The platform RPCs check permission (billing.view / billing.manage /
 * subscriptions.view), MFA, a live session, a reason, optimistic versions and assignment rules,
 * and write the platform audit. Access changes only through public.winning_entitlements.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  addonInput,
  assignAddonInput,
  cancelAssignmentInput,
  companyAddonsInput,
  updateAssignmentInput,
  type AddonCatalogue,
  type CompanyAddons,
} from "./addons";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty platform response.");
  return result.data as T;
}

export const getAddonCatalogue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    unwrap<AddonCatalogue>(await context.supabase.rpc("platform_addon_catalogue" as never)),
  );

export const saveAddon = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => addonInput.parse(v))
  .handler(async ({ context, data }) => {
    const { reason, expectedVersion, ...payload } = data;
    return unwrap<{ code: string; version: number }>(
      await context.supabase.rpc(
        "platform_upsert_addon" as never,
        { _payload: payload, _expected_version: expectedVersion, _reason: reason } as never,
      ),
    );
  });

export const getCompanyAddons = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => companyAddonsInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<CompanyAddons>(
      await context.supabase.rpc(
        "platform_company_addons" as never,
        { _company_id: data.companyId } as never,
      ),
    ),
  );

export const assignAddon = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => assignAddonInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ id: string; quantity: number }>(
      await context.supabase.rpc(
        "platform_assign_addon" as never,
        {
          _company_id: data.companyId,
          _addon_code: data.addonCode,
          _quantity: data.quantity,
          _starts_at: data.startsAt,
          _ends_at: data.endsAt,
          _reason: data.reason,
        } as never,
      ),
    ),
  );

export const updateAddonAssignment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => updateAssignmentInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ id: string; quantity: number }>(
      await context.supabase.rpc(
        "platform_update_addon_assignment" as never,
        {
          _id: data.id,
          _quantity: data.quantity,
          _ends_at: data.endsAt,
          _reason: data.reason,
        } as never,
      ),
    ),
  );

export const cancelAddonAssignment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => cancelAssignmentInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ id: string; status: "cancelled" }>(
      await context.supabase.rpc(
        "platform_cancel_addon_assignment" as never,
        { _id: data.id, _reason: data.reason } as never,
      ),
    ),
  );
