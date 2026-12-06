import { describe, expect, it } from "vitest";
import { subscriptionPriceLine } from "./subscription-format";

describe("subscriptionPriceLine", () => {
  const base = { currency: "INR", billingInterval: "month", complimentaryGrant: false };
  it("explains a missing price instead of showing a dash", () => {
    expect(subscriptionPriceLine({ ...base, unitAmountMinor: null, status: "trialing" })).toBe(
      "Free trial: price is set when they subscribe",
    );
    expect(
      subscriptionPriceLine({
        ...base,
        unitAmountMinor: null,
        status: "active",
        complimentaryGrant: true,
      }),
    ).toBe("Complimentary: no charge");
    expect(subscriptionPriceLine({ ...base, unitAmountMinor: null, status: "active" })).toBe(
      "No price recorded",
    );
  });
  it("shows the charged price when there is one", () => {
    expect(subscriptionPriceLine({ ...base, unitAmountMinor: 99900, status: "active" })).toMatch(
      /999.*\/ mo/,
    );
  });
});
