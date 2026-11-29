// In-memory stand-ins for src/lib/platform/feature-admin.functions.ts in the browser fixture.
// Every payload is parsed with the real server schemas, so the UI cannot send what the server
// would reject. Database rules (permissions, immutability, dependencies, audit) are covered by
// tests/integration/billing-11-feature-admin.sql, not here.
import {
  draftPlanFeaturesSchema,
  setFeatureRolloutSchema,
  updatePlanVersionFeaturesSchema,
  type FeatureRollouts,
  type PlanFeatureMatrix,
} from "@/lib/platform/feature-admin";

const params = () => new URLSearchParams(window.location.search);
const readonly = () => params().get("readonly") === "true";

export type FeatureAdminCall = { fn: string; data: unknown };
declare global {
  interface Window {
    __featureAdminCalls?: FeatureAdminCall[];
  }
}
function record(fn: string, data: unknown) {
  window.__featureAdminCalls = [...(window.__featureAdminCalls ?? []), { fn, data }];
}

const PUBLISHED = "6f1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7";
const DRAFT = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
const ROLLOUT = "a7b8c9d0-e1f2-4a3b-9c4d-5e6f7a8b9c0d";

const matrix: PlanFeatureMatrix = {
  canEdit: true,
  plans: [
    {
      code: "pro",
      name: "Pro",
      rank: 2,
      isPublic: true,
      isActive: true,
      versions: [
        {
          id: DRAFT,
          versionNo: 4,
          status: "draft",
          visibility: "draft",
          reason: "Spring bundle",
          createdBy: "fixture-owner",
          createdAt: "2026-11-29T10:00:00Z",
          publishedAt: null,
          priceBook: true,
          editable: true,
          limits: { seats: { enabled: true, limit: 5 } },
        },
        {
          id: PUBLISHED,
          versionNo: 3,
          status: "published",
          visibility: "live",
          reason: "Launch",
          createdBy: "fixture-owner",
          createdAt: "2026-11-01T10:00:00Z",
          publishedAt: "2026-11-02T10:00:00Z",
          priceBook: true,
          editable: false,
          limits: { seats: { enabled: true, limit: 5 } },
        },
      ],
    },
  ],
  features: [
    {
      key: "bank_import",
      label: "Bank import",
      description: "Statement upload.",
      category: "module",
      module: "banking",
      metering: "none",
      availability: "available",
      defaultEnabled: false,
    },
    {
      key: "bank_feeds",
      label: "Bank feeds",
      description: "Live feeds.",
      category: "module",
      module: "banking",
      metering: "none",
      availability: "available",
      defaultEnabled: false,
    },
    {
      key: "seats",
      label: "Seats",
      description: "Member seats.",
      category: "limit",
      module: "accounting",
      metering: "count",
      availability: "available",
      defaultEnabled: true,
    },
  ],
  dependencies: [{ featureKey: "bank_feeds", otherKey: "bank_import", kind: "requires" }],
  history: [
    {
      id: 1,
      action: "plan.limits_drafted",
      versionId: DRAFT,
      actor: "fixture-owner",
      reason: "Spring bundle",
      at: "2026-11-29T10:00:00Z",
      before: { fromVersionId: PUBLISHED, features: { seats: { enabled: true, limit: 3 } } },
      after: { status: "draft", features: { seats: { enabled: true, limit: 5 } } },
    },
  ],
};

const rollouts: FeatureRollouts = {
  canManage: true,
  features: [
    {
      key: "seats",
      label: "Seats",
      module: "accounting",
      availability: "available",
      current: {
        id: ROLLOUT,
        feature_key: "seats",
        mode: "percentage",
        percent: 10,
        allowlist: [],
        target_region: null,
        starts_at: null,
        ends_at: null,
        reason: "Pilot",
        created_by: "fixture-owner",
        created_at: "2026-11-28T10:00:00Z",
      },
      killSwitch: false,
    },
    {
      key: "bank_feeds",
      label: "Bank feeds",
      module: "banking",
      availability: "available",
      current: null,
      killSwitch: true,
    },
  ],
  history: [],
  audit: [],
};

export async function getPlanFeatureMatrix() {
  const edit = !readonly();
  return {
    ...matrix,
    canEdit: edit,
    plans: matrix.plans.map((plan) => ({
      ...plan,
      versions: plan.versions.map((v) => ({ ...v, editable: edit && v.editable })),
    })),
  };
}

export async function updatePlanVersionFeatures({ data }: { data: unknown }) {
  const input = updatePlanVersionFeaturesSchema.parse(data);
  record("updatePlanVersionFeatures", input);
  const version = matrix.plans[0]?.versions.find((v) => v.id === input.versionId);
  if (!version) throw new Error("Plan version not found");
  for (const change of input.changes) {
    version.limits[change.featureKey] = { enabled: change.enabled, limit: change.limit };
  }
  return { versionId: version.id, status: "draft" as const, changed: input.changes.length };
}

export async function draftPlanFeatures({ data }: { data: unknown }) {
  const input = draftPlanFeaturesSchema.parse(data);
  record("draftPlanFeatures", input);
  return { versionId: DRAFT, status: "draft" as const, fromVersionId: PUBLISHED };
}

let staleOnce = params().get("stale") === "true";
export async function listFeatureRollouts({ data }: { data: { featureKey: string | null } }) {
  const features = rollouts.features.filter((f) => !data.featureKey || f.key === data.featureKey);
  const current = features.find((f) => f.key === data.featureKey)?.current ?? null;
  return {
    ...rollouts,
    canManage: !readonly(),
    features,
    history: data.featureKey && current ? [current] : [],
  };
}

export async function setFeatureRollout({ data }: { data: unknown }) {
  const input = setFeatureRolloutSchema.parse(data);
  record("setFeatureRollout", input);
  if (staleOnce) {
    staleOnce = false;
    throw new Error("This rollout changed since you opened it. Reload and try again.");
  }
  return {
    ok: true as const,
    id: "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e",
    supersedes: input.expectedCurrent,
  };
}
