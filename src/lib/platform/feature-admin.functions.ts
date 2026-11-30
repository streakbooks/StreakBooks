import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  draftPlanFeaturesSchema,
  featureRolloutsResult,
  listFeatureRolloutsSchema,
  planFeatureMatrixResult,
  planFeatureMatrixSchema,
  setFeatureRolloutSchema,
  updatePlanVersionFeaturesSchema,
} from "./feature-admin";

// User-scoped client only: the database enforces platform role, MFA, immutability,
// dependencies, locking and audit. Nothing here grants access by itself.
function unwrap<T>(
  result: { data: unknown; error: { message: string } | null },
  schema: z.ZodType<T>,
): T {
  setResponseHeader("Cache-Control", "private, no-store");
  if (result.error) throw new Error(result.error.message);
  const parsed = schema.safeParse(result.data);
  if (!parsed.success) throw new Error("The server returned an unexpected response.");
  return parsed.data;
}

const draftResult = z.object({
  versionId: z.string(),
  status: z.enum(["draft", "review"]),
  fromVersionId: z.string(),
});
const updateResult = z.object({
  versionId: z.string(),
  status: z.enum(["draft", "review"]),
  changed: z.number(),
});
const rolloutResult = z.object({
  ok: z.literal(true),
  id: z.string(),
  supersedes: z.string().nullable(),
});

export const getPlanFeatureMatrix = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => planFeatureMatrixSchema.parse(v ?? {}))
  .handler(async ({ context, data }) =>
    unwrap(
      await context.supabase.rpc(
        "platform_plan_feature_matrix" as never,
        { _plan_code: data.planCode } as never,
      ),
      planFeatureMatrixResult,
    ),
  );

export const draftPlanFeatures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => draftPlanFeaturesSchema.parse(v))
  .handler(async ({ context, data }) =>
    unwrap(
      await context.supabase.rpc(
        "platform_draft_plan_limits" as never,
        { _plan_code: data.planCode, _changes: data.changes, _reason: data.reason } as never,
      ),
      draftResult,
    ),
  );

export const updatePlanVersionFeatures = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => updatePlanVersionFeaturesSchema.parse(v))
  .handler(async ({ context, data }) =>
    unwrap(
      await context.supabase.rpc(
        "platform_update_plan_version_limits" as never,
        { _version_id: data.versionId, _changes: data.changes, _reason: data.reason } as never,
      ),
      updateResult,
    ),
  );

export const listFeatureRollouts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => listFeatureRolloutsSchema.parse(v ?? {}))
  .handler(async ({ context, data }) =>
    unwrap(
      await context.supabase.rpc(
        "platform_list_feature_rollouts" as never,
        { _feature_key: data.featureKey } as never,
      ),
      featureRolloutsResult,
    ),
  );

export const setFeatureRollout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((v: unknown) => setFeatureRolloutSchema.parse(v))
  .handler(async ({ context, data }) =>
    unwrap(
      await context.supabase.rpc(
        "platform_set_feature_rollout" as never,
        {
          _feature_key: data.featureKey,
          _mode: data.mode,
          _percent: data.mode === "percentage" ? data.percent : null,
          _allowlist: data.mode === "allowlist" || data.mode === "internal" ? data.allowlist : [],
          _target_region: data.mode === "region" ? (data.targetRegion ?? "").toUpperCase() : null,
          _starts_at: data.startsAt,
          _ends_at: data.endsAt,
          _expected_current: data.expectedCurrent,
          _reason: data.reason,
        } as never,
      ),
      rolloutResult,
    ),
  );
