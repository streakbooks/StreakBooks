import { describe, expect, it } from "vitest";
import type { CatalogueFeatureRow } from "./feature-admin";
import {
  basePrice,
  featureDelta,
  industryFit,
  parseMajorToMinor,
  yearlyPriceHint,
  yearlyPriceProblem,
  parsePlanDetailSearch,
  parsePlanListSearch,
  planCreateInput,
  saleStatus,
  versionIssues,
  type CataloguePlan,
  type PlanVersionSummary,
} from "./plan-catalogue";
import type { Industry } from "./product-catalogue";

const feature = (key: string, module: string, defaultEnabled = false): CatalogueFeatureRow => ({
  key,
  label: key,
  description: "",
  category: "module",
  module,
  metering: "none",
  availability: "available",
  defaultEnabled,
});
const features = [
  feature("bank_import", "banking"),
  feature("bank_feeds", "banking"),
  feature("inventory", "inventory"),
  feature("users", "core", true),
];
const deps = [{ featureKey: "bank_feeds", otherKey: "bank_import", kind: "requires" as const }];

const version = (status: PlanVersionSummary["status"]): PlanVersionSummary => ({
  id: status,
  versionNo: 1,
  status,
  visibility: "live",
  name: "Plan",
  summary: "",
  reason: null,
  priceBook: true,
  createdBy: null,
  createdByName: null,
  createdAt: "",
  publishedAt: null,
  subscribers: 0,
  prices: [],
});
const plan = (over: Partial<CataloguePlan>): CataloguePlan => ({
  code: "pro",
  name: "Pro",
  audience: "",
  summary: "",
  isPublic: true,
  isActive: true,
  sortOrder: 0,
  rank: 0,
  trialEnabled: false,
  trialDays: 30,
  pricingSource: "price_book",
  updatedAt: "",
  subscribers: {},
  versions: [version("published")],
  priceInputs: [],
  ...over,
});

describe("money entry", () => {
  it("converts major units to integer minor units without floating point", () => {
    expect(parseMajorToMinor("29")).toBe(2900);
    expect(parseMajorToMinor("29.9")).toBe(2990);
    expect(parseMajorToMinor("0.07")).toBe(7);
    expect(parseMajorToMinor("19.999")).toBeNull();
    expect(parseMajorToMinor("-5")).toBeNull();
    expect(parseMajorToMinor("1e3")).toBeNull();
  });
});

describe("sale status", () => {
  it("mirrors what checkout can sell", () => {
    expect(saleStatus(plan({}))).toBe("on_sale");
    expect(saleStatus(plan({ isPublic: false }))).toBe("hidden");
    expect(saleStatus(plan({ versions: [version("draft")] }))).toBe("draft");
    expect(saleStatus(plan({ isActive: false }))).toBe("not_on_sale");
    expect(saleStatus(plan({ pricingSource: "legacy" }))).toBe("legacy");
  });
});

describe("feature rules", () => {
  it("finds every dependency issue that would block publishing", () => {
    const issues = versionIssues(
      { bank_feeds: { enabled: true, limit: null } },
      { features, dependencies: deps },
    );
    expect(issues.map((i) => `${i.featureKey}>${i.otherKey}`)).toEqual(["bank_feeds>bank_import"]);
    expect(
      versionIssues(
        { bank_feeds: { enabled: true, limit: null }, bank_import: { enabled: true, limit: null } },
        { features, dependencies: deps },
      ),
    ).toEqual([]);
  });

  it("describes what new subscribers gain, lose and see change", () => {
    expect(
      featureDelta(
        { inventory: { enabled: true, limit: null }, users: { enabled: true, limit: 3 } },
        { bank_import: { enabled: true, limit: null }, users: { enabled: true, limit: 5 } },
        features,
      ),
    ).toEqual({
      added: ["bank_import"],
      removed: ["inventory"],
      limitChanges: [{ key: "users", from: 3, to: 5 }],
    });
  });

  it("shows what each industry receives from the plan", () => {
    const industry = (code: string, excluded: string[]): Industry => ({
      code,
      name: code,
      description: null,
      status: "active",
      sortOrder: 0,
      defaultSettings: {},
      version: 1,
      createdAt: "",
      updatedAt: "",
      updatedBy: null,
      customers: 0,
      activeSubscriptions: 0,
      rules: excluded.map((featureKey) => ({ featureKey, eligible: false, updatedAt: "" })),
      dependencyIssues: [],
    });
    const fit = industryFit(
      new Set(["bank_import", "bank_feeds", "inventory"]),
      [industry("general_business", []), industry("education", ["inventory"])],
      features,
    );
    expect(fit[0]).toMatchObject({ excluded: [], unavailableModules: [] });
    expect(fit[1]).toMatchObject({
      available: ["bank_feeds", "bank_import"],
      excluded: ["inventory"],
      unavailableModules: ["inventory"],
    });
  });
});

describe("inputs and URLs", () => {
  it("validates new plans", () => {
    const base = {
      code: "growth_plus",
      name: "Growth Plus",
      summary: "",
      audience: "",
      rank: 25,
      sortOrder: 25,
      trialEnabled: true,
      trialDays: 14,
      monthlyUsdMinor: 2900,
      yearlyUsdMinor: null,
      templatePlan: null,
      reason: "Launch",
    };
    expect(planCreateInput.parse(base).code).toBe("growth_plus");
    expect(() => planCreateInput.parse({ ...base, trialDays: 0 })).toThrow();
    expect(() => planCreateInput.parse({ ...base, monthlyUsdMinor: 0 })).toThrow();
  });

  it("parses list and detail URLs", () => {
    expect(parsePlanListSearch({ q: " pro ", status: "on_sale", view: "compare" })).toEqual({
      q: "pro",
      status: "on_sale",
      view: "compare",
    });
    expect(parsePlanListSearch({ status: "x", view: "grid" })).toEqual({
      q: undefined,
      status: undefined,
      view: undefined,
    });
    expect(parsePlanDetailSearch({ tab: "pricing" })).toEqual({ tab: "pricing" });
    expect(parsePlanDetailSearch({ tab: "overview" })).toEqual({ tab: undefined });
  });
});

describe("yearlyPriceProblem", () => {
  it("accepts an empty yearly price or a sensible discount", () => {
    expect(yearlyPriceProblem(1000, null)).toBeNull();
    expect(yearlyPriceProblem(1000, 10000)).toBeNull();
    expect(yearlyPriceProblem(1000, 12000)).toBeNull();
  });
  it("flags a yearly price below one month or above twelve", () => {
    expect(yearlyPriceProblem(1000, 2900)).toBeNull();
    expect(yearlyPriceProblem(1000, 900)).toMatch(/lower than one month/);
    expect(yearlyPriceProblem(1000, 12001)).toMatch(/more than twelve/);
  });
});

describe("yearlyPriceHint", () => {
  it("makes an unusual yearly price obvious", () => {
    expect(yearlyPriceHint(1000, 2900)).toBe("Equal to 2.9 months of the monthly price (76% off).");
    expect(yearlyPriceHint(2900, 29000)).toBe("Equal to 10 months of the monthly price (17% off).");
    expect(yearlyPriceHint(1000, null)).toBeNull();
  });
});

describe("basePrice", () => {
  const price = (currency: string, amountMinor: number) => ({
    country: null,
    currency,
    interval: "month" as const,
    amountMinor,
    strategy: "manual",
    needsReview: false,
  });
  const version = (prices: ReturnType<typeof price>[]) =>
    ({ prices }) as unknown as Parameters<typeof basePrice>[0];
  it("prefers the USD base row and falls back to a legacy currency", () => {
    expect(basePrice(version([price("GBP", 900), price("USD", 1200)]), "month")?.currency).toBe(
      "USD",
    );
    expect(basePrice(version([price("GBP", 900)]), "month")?.currency).toBe("GBP");
    expect(basePrice(version([]), "month")).toBeNull();
  });
});
