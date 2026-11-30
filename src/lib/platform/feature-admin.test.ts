import { describe, expect, it } from "vitest";
import {
  auditFeatureDiff,
  changedFeatures,
  describeCell,
  describeRollout,
  draftPlanFeaturesSchema,
  effectiveEnabled,
  isJsonValue,
  isStaleRolloutError,
  parseAllowlist,
  pendingDependencyIssues,
  planFeatureMatrixResult,
  rolloutIssues,
  setFeatureRolloutSchema,
  updatePlanVersionFeaturesSchema,
  type CatalogueFeatureRow,
  type RolloutDraft,
} from "./feature-admin";

const feature = (
  key: string,
  overrides: Partial<CatalogueFeatureRow> = {},
): CatalogueFeatureRow => ({
  key,
  label: key,
  description: "",
  category: "module",
  module: "accounting",
  metering: "none",
  availability: "available",
  defaultEnabled: false,
  ...overrides,
});
const features = [
  feature("base"),
  feature("addon"),
  feature("rival"),
  feature("seats", { metering: "count", defaultEnabled: true }),
];
const dependencies = [
  { featureKey: "addon", otherKey: "base", kind: "requires" as const },
  { featureKey: "addon", otherKey: "rival", kind: "conflicts" as const },
];
const VERSION = "8f14e45f-ceea-467a-9575-0d3b1e2c7a10";
const ORG = "3c59dc04-8a7e-4b7a-b1b4-6e1f4c2a9d01";
const draft = (overrides: Partial<RolloutDraft> = {}): RolloutDraft => ({
  featureKey: "seats",
  mode: "immediate",
  percent: null,
  allowlist: [],
  targetRegion: null,
  startsAt: null,
  endsAt: null,
  expectedCurrent: null,
  reason: "Launch to everyone",
  ...overrides,
});
const NOW = new Date("2026-11-30T00:00:00.000Z");

describe("plan feature change schemas", () => {
  it("accepts a valid draft and trims the reason", () => {
    const parsed = draftPlanFeaturesSchema.parse({
      planCode: "pro",
      changes: [{ featureKey: "seats", enabled: true, limit: 12 }],
      reason: "  Raise seats  ",
    });
    expect(parsed.reason).toBe("Raise seats");
  });
  it("rejects duplicate features, fractional or negative limits, and short reasons", () => {
    const base = { planCode: "pro", reason: "Valid reason" };
    expect(
      draftPlanFeaturesSchema.safeParse({
        ...base,
        changes: [
          { featureKey: "seats", enabled: true, limit: 1 },
          { featureKey: "seats", enabled: false, limit: null },
        ],
      }).success,
    ).toBe(false);
    expect(
      draftPlanFeaturesSchema.safeParse({
        ...base,
        changes: [{ featureKey: "seats", enabled: true, limit: 2.5 }],
      }).success,
    ).toBe(false);
    expect(
      draftPlanFeaturesSchema.safeParse({
        ...base,
        changes: [{ featureKey: "seats", enabled: true, limit: -1 }],
      }).success,
    ).toBe(false);
    expect(
      draftPlanFeaturesSchema.safeParse({
        planCode: "pro",
        reason: "x",
        changes: [{ featureKey: "seats", enabled: true, limit: null }],
      }).success,
    ).toBe(false);
    expect(draftPlanFeaturesSchema.safeParse({ ...base, changes: [] }).success).toBe(false);
  });
  it("requires a UUID version for in-place edits", () => {
    const changes = [{ featureKey: "seats", enabled: true, limit: null }];
    expect(
      updatePlanVersionFeaturesSchema.safeParse({ versionId: "pro", changes, reason: "Edit" })
        .success,
    ).toBe(false);
    expect(
      updatePlanVersionFeaturesSchema.safeParse({ versionId: VERSION, changes, reason: "Edit" })
        .success,
    ).toBe(true);
  });
});

describe("plan feature helpers", () => {
  it("falls back to the catalogue default when a version has no row", () => {
    expect(
      [...effectiveEnabled({ base: { enabled: true, limit: null } }, features)].sort(),
    ).toEqual(["base", "seats"]);
  });
  it("reports only dependency issues that touch a pending change", () => {
    const limits = { addon: { enabled: true, limit: null } };
    expect(
      pendingDependencyIssues({
        limits,
        changes: [{ featureKey: "seats", enabled: true, limit: 3 }],
        features,
        dependencies,
      }),
    ).toEqual([]);
    expect(
      pendingDependencyIssues({
        limits: {},
        changes: [{ featureKey: "addon", enabled: true, limit: null }],
        features,
        dependencies,
      }).map((issue) => issue.kind),
    ).toEqual(["missing"]);
    expect(
      pendingDependencyIssues({
        limits: { base: { enabled: true, limit: null }, addon: { enabled: true, limit: null } },
        changes: [{ featureKey: "rival", enabled: true, limit: null }],
        features,
        dependencies,
      }).map((issue) => issue.kind),
    ).toEqual(["conflict"]);
  });
  it("sends only edits that differ from the stored version", () => {
    expect(
      changedFeatures(
        { seats: { enabled: true, limit: 5 } },
        {
          seats: { enabled: true, limit: 5 },
          base: { enabled: false, limit: null },
          addon: { enabled: true, limit: null },
        },
        features,
      ),
    ).toEqual([{ featureKey: "addon", enabled: true, limit: null }]);
  });
  it("builds a per-feature before/after diff from audit state", () => {
    expect(
      auditFeatureDiff(
        { features: { seats: { enabled: true, limit: 5 }, base: null } },
        { features: { seats: { enabled: true, limit: 12 }, base: { enabled: true, limit: null } } },
      ),
    ).toEqual([
      { featureKey: "base", before: null, after: { enabled: true, limit: null } },
      {
        featureKey: "seats",
        before: { enabled: true, limit: 5 },
        after: { enabled: true, limit: 12 },
      },
    ]);
    expect(auditFeatureDiff(null, "not an object")).toEqual([]);
  });
  it("describes cells for on/off and metered features", () => {
    expect(describeCell(null, false)).toBe("Catalogue default");
    expect(describeCell({ enabled: false, limit: null }, true)).toBe("Off");
    expect(describeCell({ enabled: true, limit: null }, true)).toBe("On · unlimited");
    expect(describeCell({ enabled: true, limit: 1200 }, true)).toBe("On · limit 1,200");
  });
  it("parses the matrix RPC shape", () => {
    expect(
      planFeatureMatrixResult.safeParse({
        canEdit: true,
        plans: [],
        features: [],
        dependencies: [],
        history: [],
      }).success,
    ).toBe(true);
    expect(planFeatureMatrixResult.safeParse({ canEdit: "yes" }).success).toBe(false);
  });
});

describe("rollout rules", () => {
  it("accepts every supported mode with its required fields", () => {
    const valid: RolloutDraft[] = [
      draft(),
      draft({ mode: "percentage", percent: 25 }),
      draft({ mode: "scheduled", startsAt: "2026-12-01T09:00:00.000Z" }),
      draft({ mode: "allowlist", allowlist: [ORG] }),
      draft({ mode: "internal", allowlist: [ORG] }),
      draft({ mode: "trial" }),
      draft({ mode: "region", targetRegion: "in" }),
    ];
    for (const row of valid) expect(rolloutIssues(row, NOW)).toEqual([]);
  });
  it("mirrors the database refusals", () => {
    expect(rolloutIssues(draft({ mode: "percentage", percent: 101 }), NOW)).toHaveLength(1);
    expect(rolloutIssues(draft({ mode: "percentage", percent: null }), NOW)).toHaveLength(1);
    expect(rolloutIssues(draft({ mode: "scheduled" }), NOW)).toHaveLength(1);
    expect(rolloutIssues(draft({ mode: "region", targetRegion: "GBR" }), NOW)).toHaveLength(1);
    expect(rolloutIssues(draft({ mode: "allowlist" }), NOW)).toHaveLength(1);
    expect(
      rolloutIssues(
        draft({ startsAt: "2026-12-05T00:00:00.000Z", endsAt: "2026-12-04T00:00:00.000Z" }),
        NOW,
      ),
    ).toContain("Rollout end must be after its start.");
    expect(rolloutIssues(draft({ endsAt: "2026-11-29T00:00:00.000Z" }), NOW)).toContain(
      "Rollout end must be in the future.",
    );
    expect(rolloutIssues(draft({ reason: " a " }), NOW)).toHaveLength(1);
  });
  it("never accepts a kill switch as a rollout mode", () => {
    expect(setFeatureRolloutSchema.safeParse({ ...draft(), mode: "killed" }).success).toBe(false);
  });
  it("validates organisation ids in the schema", () => {
    expect(
      setFeatureRolloutSchema.safeParse({ ...draft(), mode: "allowlist", allowlist: ["acme"] })
        .success,
    ).toBe(false);
  });
});

describe("rollout helpers", () => {
  it("splits pasted organisation ids and reports invalid tokens", () => {
    expect(parseAllowlist(`${ORG.toUpperCase()}, ${ORG}\nnot-an-id`)).toEqual({
      ids: [ORG],
      invalid: ["not-an-id"],
    });
  });
  it("summarises the current rollout", () => {
    const row = {
      id: VERSION,
      feature_key: "seats",
      mode: "percentage",
      percent: 25,
      allowlist: [],
      target_region: null,
      starts_at: null,
      ends_at: null,
      reason: "Quarter",
      created_by: null,
      created_at: "2026-11-30T00:00:00Z",
    };
    expect(describeRollout(null)).toMatch(/No rollout/);
    expect(describeRollout(row)).toBe("25% of organisations");
    expect(describeRollout({ ...row, mode: "allowlist", allowlist: [ORG] })).toBe(
      "1 named organisation",
    );
  });
  it("recognises the stale-edit refusal", () => {
    expect(
      isStaleRolloutError(
        new Error("This rollout changed since you opened it. Reload and try again."),
      ),
    ).toBe(true);
    expect(isStaleRolloutError(new Error("Unknown feature"))).toBe(false);
  });
});

describe("audit JSON", () => {
  it("accepts JSON and rejects non-serialisable values", () => {
    expect(isJsonValue({ a: [1, "b", null, { c: true }] })).toBe(true);
    expect(isJsonValue(undefined)).toBe(false);
    expect(isJsonValue({ a: () => 1 })).toBe(false);
    expect(isJsonValue(Number.NaN)).toBe(false);
  });
});
