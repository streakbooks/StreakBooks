import { describe, expect, it } from "vitest";
import {
  addonInput,
  assignmentBlocker,
  describeAddonEffect,
  endOfDayIso,
  limitIncrements,
  parseAddonDetailSearch,
  parseAddonListSearch,
  type AddonInput,
} from "./addons";

const base: AddonInput = {
  code: "growth_pack",
  name: "Growth pack",
  description: "",
  status: "active",
  currency: "USD",
  monthlyAmountMinor: 900,
  yearlyAmountMinor: null,
  unitLabel: "pack",
  maxQuantity: 3,
  compatiblePlans: [],
  eligibleIndustries: [],
  features: [{ featureKey: "projects", limitIncrement: null }],
  expectedVersion: null,
  reason: "Launch",
};

describe("addonInput", () => {
  it("accepts a complete add-on", () => {
    expect(addonInput.safeParse(base).success).toBe(true);
  });
  it("refuses an add-on on sale that unlocks nothing", () => {
    const parsed = addonInput.safeParse({ ...base, features: [] });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toMatch(/at least one feature/);
  });
  it("allows a draft without features", () => {
    expect(addonInput.safeParse({ ...base, status: "draft", features: [] }).success).toBe(true);
  });
  it("refuses duplicate features, fractional money and zero increments", () => {
    expect(
      addonInput.safeParse({
        ...base,
        features: [base.features[0]!, base.features[0]!],
      }).success,
    ).toBe(false);
    expect(addonInput.safeParse({ ...base, monthlyAmountMinor: 9.5 }).success).toBe(false);
    expect(
      addonInput.safeParse({ ...base, features: [{ featureKey: "x", limitIncrement: 0 }] }).success,
    ).toBe(false);
  });
});

describe("assignmentBlocker", () => {
  const addon = { name: "Growth pack", compatiblePlans: ["growth"], eligibleIndustries: [] };
  it("explains plan, industry and duplicate refusals", () => {
    expect(
      assignmentBlocker(addon, { planCode: "starter", industryCode: "retail" }, [], "growth_pack"),
    ).toMatch(/plan/);
    expect(
      assignmentBlocker(
        { ...addon, compatiblePlans: [], eligibleIndustries: ["retail"] },
        { planCode: "growth", industryCode: "education" },
        [],
        "growth_pack",
      ),
    ).toMatch(/industry/);
    expect(
      assignmentBlocker(
        addon,
        { planCode: "growth", industryCode: null },
        [{ addonCode: "growth_pack", status: "active" }],
        "growth_pack",
      ),
    ).toMatch(/already has/);
  });
  it("allows a compatible business, including after an earlier assignment ended", () => {
    expect(
      assignmentBlocker(
        addon,
        { planCode: "growth", industryCode: null },
        [{ addonCode: "growth_pack", status: "cancelled" }],
        "growth_pack",
      ),
    ).toBeNull();
  });
});

describe("effects", () => {
  const features = [
    { featureKey: "projects", limitIncrement: null },
    { featureKey: "invoices", limitIncrement: 5 },
  ];
  it("describes what the add-on does", () => {
    expect(describeAddonEffect(features, new Map([["projects", "Projects"]]), "pack")).toEqual([
      "Unlocks Projects",
      "invoices: +5 per pack",
    ]);
  });
  it("multiplies limit increments by quantity", () => {
    expect(limitIncrements(features, 3)).toEqual([{ featureKey: "invoices", increment: 15 }]);
  });
});

describe("search and dates", () => {
  it("keeps only known values", () => {
    expect(parseAddonListSearch({ q: "  pack ", status: "bogus" })).toEqual({ q: "pack" });
    expect(parseAddonListSearch({ status: "retired" })).toEqual({ status: "retired" });
    expect(parseAddonDetailSearch({ tab: "customers" })).toEqual({ tab: "customers" });
    expect(parseAddonDetailSearch({ tab: "overview" })).toEqual({});
  });
  it("turns a date into the end of that UTC day", () => {
    expect(endOfDayIso("2027-01-31")).toBe("2027-01-31T23:59:59.000Z");
    expect(endOfDayIso("31/01/2027")).toBeNull();
    expect(endOfDayIso("")).toBeNull();
  });
});
