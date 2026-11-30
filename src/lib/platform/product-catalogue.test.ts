import { describe, expect, it } from "vitest";
import type { PlanFeatureMatrix } from "./feature-admin";
import {
  featureRelations,
  industryInput,
  industryRulesInput,
  isEligible,
  parseFeatureListSearch,
  planInclusion,
  previewDependencyIssues,
  ruleChanges,
  suggestIndustryCode,
  type CatalogueDependency,
} from "./product-catalogue";

const deps: CatalogueDependency[] = [
  { featureKey: "bank_feeds", otherKey: "bank_import", kind: "requires" },
  { featureKey: "inventory", otherKey: "purchases", kind: "requires" },
  { featureKey: "pos", otherKey: "inventory", kind: "optional" },
  { featureKey: "payroll_uk", otherKey: "payroll_in", kind: "conflicts" },
];
const label = (key: string) => key.replaceAll("_", " ");

describe("industry eligibility", () => {
  it("treats a missing rule as eligible", () => {
    const rules = [{ featureKey: "pos", eligible: false, updatedAt: "" }];
    expect(isEligible(rules, "pos")).toBe(false);
    expect(isEligible(rules, "inventory")).toBe(true);
  });

  it("previews the dependency refusal the server applies", () => {
    expect(previewDependencyIssues(new Set(["bank_import"]), deps, label)).toEqual([
      {
        featureKey: "bank_feeds",
        featureLabel: "bank feeds",
        requiresKey: "bank_import",
        requiresLabel: "bank import",
      },
    ]);
    expect(previewDependencyIssues(new Set(["bank_import", "bank_feeds"]), deps, label)).toEqual(
      [],
    );
    expect(previewDependencyIssues(new Set(["bank_feeds"]), deps, label)).toEqual([]);
  });

  it("sends only the rules that changed, clearing rows that return to the default", () => {
    const rules = [
      { featureKey: "pos", eligible: false, updatedAt: "" },
      { featureKey: "payroll_uk", eligible: false, updatedAt: "" },
    ];
    expect(ruleChanges(rules, new Set(["pos", "inventory"]))).toEqual([
      { featureKey: "inventory", eligible: false },
      { featureKey: "payroll_uk", eligible: null },
    ]);
    expect(ruleChanges(rules, new Set(["pos", "payroll_uk"]))).toEqual([]);
  });
});

describe("feature relations", () => {
  it("shows both directions of the graph", () => {
    expect(featureRelations("inventory", deps)).toEqual({
      requires: ["purchases"],
      requiredBy: [],
      conflicts: [],
      optional: [],
    });
    expect(featureRelations("bank_import", deps).requiredBy).toEqual(["bank_feeds"]);
    expect(featureRelations("payroll_in", deps).conflicts).toEqual(["payroll_uk"]);
  });
});

describe("plan inclusion", () => {
  const version = (
    versionNo: number,
    status: "published" | "draft",
    limits: PlanFeatureMatrix["plans"][number]["versions"][number]["limits"],
  ) => ({
    id: `v${versionNo}`,
    versionNo,
    status,
    visibility: "live",
    reason: null,
    createdBy: null,
    createdAt: "",
    publishedAt: null,
    priceBook: true,
    editable: status === "draft",
    limits,
  });
  const matrix: PlanFeatureMatrix = {
    canEdit: true,
    plans: [
      {
        code: "standard",
        name: "Standard",
        rank: 10,
        isPublic: true,
        isActive: true,
        versions: [
          version(1, "published", { users: { enabled: true, limit: 2 } }),
          version(2, "published", { users: { enabled: true, limit: 3 } }),
          version(3, "draft", { users: { enabled: true, limit: 5 } }),
        ],
      },
      { code: "old", name: "Old", rank: 0, isPublic: false, isActive: false, versions: [] },
      {
        code: "pro",
        name: "Pro",
        rank: 20,
        isPublic: true,
        isActive: true,
        versions: [version(1, "published", {})],
      },
    ],
    features: [
      {
        key: "users",
        label: "Users",
        description: "",
        category: "core",
        module: "settings",
        metering: "seat",
        availability: "available",
        defaultEnabled: false,
      },
    ],
    dependencies: [],
    history: [],
  };

  it("uses the latest published version and flags pending drafts", () => {
    expect(planInclusion(matrix, "users")).toEqual([
      {
        planCode: "standard",
        planName: "Standard",
        isPublic: true,
        versionNo: 2,
        included: true,
        limit: 3,
        explicit: true,
        draftChange: { enabled: true, limit: 5 },
      },
      {
        planCode: "pro",
        planName: "Pro",
        isPublic: true,
        versionNo: 1,
        included: false,
        limit: null,
        explicit: false,
        draftChange: null,
      },
    ]);
  });
});

describe("inputs", () => {
  it("validates industries and rule changes", () => {
    const base = {
      code: "clinics",
      name: "Clinics",
      description: "",
      status: "draft" as const,
      sortOrder: 80,
      expectedVersion: null,
      reason: "New package",
    };
    expect(industryInput.parse(base).code).toBe("clinics");
    expect(() => industryInput.parse({ ...base, code: "Bad Code" })).toThrow();
    expect(() => industryInput.parse({ ...base, status: "inactive" })).toThrow();
    expect(() =>
      industryRulesInput.parse({
        code: "clinics",
        expectedVersion: 1,
        changes: [],
        reason: "Nothing",
      }),
    ).toThrow();
  });

  it("parses the feature list URL", () => {
    expect(
      parseFeatureListSearch({ q: " bank ", module: "banking", availability: "beta" }),
    ).toEqual({
      q: "bank",
      module: "banking",
      availability: "beta",
    });
    expect(parseFeatureListSearch({ module: "../x", availability: "<b>" })).toEqual({
      q: undefined,
      module: undefined,
      availability: undefined,
    });
  });
});

describe("industry codes", () => {
  it("suggests a valid permanent code from a name", () => {
    expect(suggestIndustryCode("Health clinics")).toBe("health_clinics");
    expect(suggestIndustryCode("  Café & Bar  ")).toBe("cafe_bar");
    expect(suggestIndustryCode("3D printing")).toBe("i_3d_printing");
    expect(suggestIndustryCode("!!!")).toBe("");
  });
});
