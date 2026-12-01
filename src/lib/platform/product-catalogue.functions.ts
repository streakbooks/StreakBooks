/**
 * Product configuration server functions. The platform RPCs check permission (features.view /
 * features.manage), MFA, a live session, optimistic versions, dependency rules and write audit.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { industryInput, industryRulesInput, type ProductCatalogue } from "./product-catalogue";

function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  if (result.data == null) throw new Error("Empty platform response.");
  return result.data as T;
}

export const getProductCatalogue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) =>
    unwrap<ProductCatalogue>(await context.supabase.rpc("platform_product_catalogue" as never)),
  );

export const saveIndustry = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => industryInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ code: string; version: number }>(
      await context.supabase.rpc(
        "platform_upsert_industry" as never,
        {
          _payload: {
            code: data.code,
            name: data.name,
            description: data.description || null,
            status: data.status,
            sort_order: data.sortOrder,
          },
          _expected_version: data.expectedVersion,
          _reason: data.reason,
        } as never,
      ),
    ),
  );

export const setIndustryFeatureRules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => industryRulesInput.parse(v))
  .handler(async ({ context, data }) =>
    unwrap<{ code: string; version: number; changed: number }>(
      await context.supabase.rpc(
        "platform_set_industry_features" as never,
        {
          _industry_code: data.code,
          _changes: data.changes,
          _expected_version: data.expectedVersion,
          _reason: data.reason,
        } as never,
      ),
    ),
  );
