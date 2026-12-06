import { describe, expect, it } from "vitest";
import {
  describeDiscount,
  eligibilitySummary,
  parsePromotionDetailSearch,
  parsePromotionListSearch,
  promotionEligibilityInput,
  statusAction,
  statusActionLabel,
  trimPercent,
} from "./promotions";

const discount = {
  kind: "percent" as const,
  percentBps: 1250,
  amountMinor: 0,
  amountCurrency: null,
  durationType: "once" as const,
  durationMonths: null,
};

describe("describeDiscount", () => {
  it("describes percentages without floating point noise", () => {
    expect(trimPercent(1000)).toBe("10%");
    expect(trimPercent(1250)).toBe("12.5%");
    expect(trimPercent(5)).toBe("0.05%");
    expect(describeDiscount(discount)).toBe("12.5% off the first payment");
  });
  it("describes fixed and repeating discounts", () => {
    expect(
      describeDiscount({
        ...discount,
        kind: "amount",
        amountMinor: 500,
        amountCurrency: "USD",
        durationType: "repeating",
        durationMonths: 3,
      }),
    ).toBe("$5.00 off each payment for 3 months");
    expect(describeDiscount({ ...discount, durationType: "forever" })).toBe(
      "12.5% off every payment",
    );
  });
  it("marks legacy kinds as earlier-plan only", () => {
    expect(describeDiscount({ ...discount, kind: "extra_trial_days" })).toContain(
      "earlier plans only",
    );
  });
});

describe("eligibilitySummary", () => {
  const names = {
    plans: new Map([["pro", "Pro"]]),
    industries: new Map([["retail", "Retail"]]),
  };
  it("says any business when unrestricted", () => {
    expect(
      eligibilitySummary(
        { planCodes: null, countries: null, industries: null, companies: [], intervals: "any" },
        names,
      ),
    ).toEqual(["Any business"]);
  });
  it("lists every restriction", () => {
    expect(
      eligibilitySummary(
        {
          planCodes: ["pro"],
          countries: ["GB"],
          industries: ["retail"],
          companies: [{ id: "x", name: "Acme" }],
          intervals: "year",
        },
        names,
      ),
    ).toEqual(["Only Acme", "Industries: Retail", "Plans: Pro", "Countries: GB", "Yearly billing"]);
  });
});

describe("statusAction", () => {
  const today = "2026-12-01";
  it("offers suspend for an active code and resume for a paused one", () => {
    expect(
      statusAction({ status: "active", isActive: true, endsOn: null, kind: "percent" }, today),
    ).toEqual({ kind: "suspend", disabledReason: null });
    expect(
      statusAction({ status: "suspended", isActive: false, endsOn: null, kind: "percent" }, today),
    ).toEqual({ kind: "resume", disabledReason: null });
  });
  it("explains why an expired code cannot be resumed and hides legacy kinds", () => {
    expect(
      statusAction(
        { status: "inactive", isActive: false, endsOn: "2026-11-30", kind: "amount" },
        today,
      )?.disabledReason,
    ).toMatch(/Expired/);
    expect(
      statusAction(
        { status: "legacy", isActive: false, endsOn: null, kind: "extra_free_months" },
        today,
      ),
    ).toBeNull();
  });
});

describe("inputs and search", () => {
  it("validates eligibility payloads", () => {
    expect(
      promotionEligibilityInput.safeParse({
        code: "SPRING10",
        industries: ["retail"],
        companyIds: ["20000000-0000-4000-8000-0000000000a1"],
        reason: "Retail push",
      }).success,
    ).toBe(true);
    expect(
      promotionEligibilityInput.safeParse({
        code: "spring",
        industries: [],
        companyIds: ["nope"],
        reason: "x",
      }).success,
    ).toBe(false);
  });
  it("keeps only known search values", () => {
    expect(parsePromotionListSearch({ q: " spring ", status: "bogus" })).toEqual({ q: "spring" });
    expect(parsePromotionListSearch({ status: "suspended" })).toEqual({ status: "suspended" });
    expect(parsePromotionDetailSearch({ tab: "redemptions" })).toEqual({ tab: "redemptions" });
    expect(parsePromotionDetailSearch({ tab: "overview" })).toEqual({});
  });
});

describe("statusActionLabel", () => {
  it("says Resume for a suspended code and Turn on for one that was never on", () => {
    expect(statusActionLabel({ kind: "resume" }, { status: "suspended" })).toBe("Resume");
    expect(statusActionLabel({ kind: "resume" }, { status: "inactive" })).toBe("Turn on");
    expect(statusActionLabel({ kind: "suspend" }, { status: "active" })).toBe("Suspend");
  });
});
