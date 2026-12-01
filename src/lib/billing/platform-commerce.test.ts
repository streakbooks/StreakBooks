import { describe, expect, it } from "vitest";
import {
  canWithdrawCancellation,
  cancellationOptions,
  platformCancelInput,
  platformPlanChangeInput,
} from "./platform-commerce";

const base = { providerSubscriptionId: null, cancelAtPeriodEnd: false };

describe("platform cancellation options", () => {
  it("lets no-card subscriptions end now or at period end", () => {
    expect(cancellationOptions({ ...base, status: "trialing", provider: "none" })).toEqual([
      "period_end",
      "now",
    ]);
  });

  it("ends provider subscriptions only at period end, once the provider confirmed them", () => {
    expect(
      cancellationOptions({
        ...base,
        status: "active",
        provider: "razorpay",
        providerSubscriptionId: "sub_1",
      }),
    ).toEqual(["period_end"]);
    expect(cancellationOptions({ ...base, status: "active", provider: "stripe" })).toEqual([]);
  });

  it("offers nothing when cancellation is scheduled or the subscription has ended", () => {
    expect(
      cancellationOptions({ ...base, status: "active", provider: "none", cancelAtPeriodEnd: true }),
    ).toEqual([]);
    for (const status of ["cancelled", "expired", "complimentary", "paused"]) {
      expect(cancellationOptions({ ...base, status, provider: "none" })).toEqual([]);
    }
    expect(cancellationOptions(null)).toEqual([]);
  });

  it("never offers to undo a Razorpay cancellation", () => {
    const scheduled = {
      ...base,
      status: "active",
      providerSubscriptionId: "sub_1",
      cancelAtPeriodEnd: true,
    };
    expect(canWithdrawCancellation({ ...scheduled, provider: "razorpay" })).toBe(false);
    expect(canWithdrawCancellation({ ...scheduled, provider: "stripe" })).toBe(true);
    expect(canWithdrawCancellation({ ...scheduled, provider: "none" })).toBe(true);
    expect(canWithdrawCancellation({ ...base, status: "active", provider: "none" })).toBe(false);
  });
});

describe("platform commerce input", () => {
  const companyId = "20000000-0000-4000-8000-000000000001";
  it("requires a reason and a known timing", () => {
    expect(() => platformCancelInput.parse({ companyId, reason: "ok", timing: "now" })).toThrow();
    expect(() =>
      platformCancelInput.parse({ companyId, reason: "Customer request", timing: "later" }),
    ).toThrow();
    expect(
      platformCancelInput.parse({ companyId, reason: " Customer request ", timing: "now" }).reason,
    ).toBe("Customer request");
  });

  it("accepts only plan codes and monthly or yearly periods", () => {
    expect(() =>
      platformPlanChangeInput.parse({
        companyId,
        reason: "Upgrade",
        planCode: "Pro Plan",
        interval: "month",
      }),
    ).toThrow();
    expect(() =>
      platformPlanChangeInput.parse({
        companyId,
        reason: "Upgrade",
        planCode: "pro",
        interval: "week",
      }),
    ).toThrow();
  });
});
