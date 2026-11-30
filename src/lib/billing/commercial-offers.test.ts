import { describe, expect, it } from "vitest";
import {
  createOfferInput,
  daysLeft,
  describeFeatureChange,
  expiryFromDay,
  offerCheckoutSearch,
  openOffer,
  type CommercialOffer,
} from "./commercial-offers";

const offer = (status: CommercialOffer["status"]) => ({ status }) as CommercialOffer;

describe("commercial offers", () => {
  it("finds the one open offer", () => {
    expect(openOffer([offer("rejected"), offer("accepted")])?.status).toBe("accepted");
    expect(openOffer([offer("withdrawn"), offer("expired"), offer("completed")])).toBeNull();
  });

  it("opens the existing subscription flow pre-selected, with the code only when there is one", () => {
    expect(offerCheckoutSearch({ planCode: "pro", interval: "year", offerCode: null })).toEqual({
      section: "subscription",
      plan: "pro",
      interval: "year",
    });
    expect(
      offerCheckoutSearch({ planCode: "pro", interval: "month", offerCode: "SAVE15" }),
    ).toEqual({
      section: "subscription",
      plan: "pro",
      interval: "month",
      code: "SAVE15",
    });
  });

  it("describes feature changes in plain words", () => {
    const base = { featureKey: "x", label: "Users", fromLimit: null, toLimit: null };
    expect(describeFeatureChange({ ...base, change: "added" })).toBe("Adds Users");
    expect(describeFeatureChange({ ...base, change: "added", toLimit: 5 })).toBe("Adds Users (5)");
    expect(describeFeatureChange({ ...base, change: "removed" })).toBe("Removes Users");
    expect(describeFeatureChange({ ...base, change: "limit", fromLimit: 3, toLimit: null })).toBe(
      "Users: 3 → unlimited",
    );
  });

  it("counts whole days left and never goes negative", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(daysLeft("2026-12-03T23:59:59Z", now)).toBe(3);
    expect(daysLeft("2026-11-30T00:00:00Z", now)).toBe(0);
  });

  it("validates staff input", () => {
    const valid = {
      companyId: "20000000-0000-4000-8000-0000000000a1",
      planCode: "professional",
      interval: "month",
      offerCode: null,
      title: "Upgrade",
      message: "",
      expiresAt: expiryFromDay("2026-12-15"),
      reason: "Sales call",
    };
    expect(createOfferInput.safeParse(valid).success).toBe(true);
    expect(createOfferInput.safeParse({ ...valid, title: "Hi" }).success).toBe(false);
    expect(createOfferInput.safeParse({ ...valid, offerCode: "lower" }).success).toBe(false);
    expect(expiryFromDay("15/12/2026")).toBeNull();
  });
});
