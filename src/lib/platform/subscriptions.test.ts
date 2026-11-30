import { describe, expect, it } from "vitest";
import {
  availableActions,
  daysUntil,
  paidProviderOverlap,
  parseSubscriptionSearch,
  statusLabel,
  subscriptionListInput,
  toListInput,
} from "./subscriptions";

const manage = ["subscriptions.view", "billing.view", "billing.manage"];

describe("subscription search", () => {
  it("keeps valid filters and clears invalid ones", () => {
    expect(
      parseSubscriptionSearch({
        q: " acme ",
        status: "trialing",
        plan: "growth",
        provider: "stripe",
        sort: "company",
        dir: "desc",
        page: "3",
      }),
    ).toEqual({
      q: "acme",
      status: "trialing",
      plan: "growth",
      provider: "stripe",
      sort: "company",
      dir: "desc",
      page: 3,
    });
    expect(
      parseSubscriptionSearch({
        status: "deleted",
        plan: "../x",
        provider: "paypal",
        sort: "created_at; drop",
        dir: "up",
        page: "0",
        q: "",
      }),
    ).toEqual({
      q: undefined,
      status: undefined,
      plan: undefined,
      provider: undefined,
      sort: undefined,
      dir: undefined,
      page: undefined,
    });
  });

  it("converts the 1-based URL page to the 0-based server page", () => {
    expect(toListInput({ page: 1 }).page).toBe(0);
    expect(toListInput({ page: 4, q: "x" })).toMatchObject({ page: 3, search: "x" });
    expect(toListInput({})).toEqual({
      search: "",
      status: null,
      plan: null,
      provider: null,
      sort: "renewal",
      dir: "asc",
      page: 0,
    });
  });

  it("server input rejects unknown keys and sorts", () => {
    expect(() => subscriptionListInput.parse({ sort: "id" })).toThrow();
    expect(() => subscriptionListInput.parse({ extra: true })).toThrow();
  });
});

describe("subscription actions", () => {
  it("offers nothing without billing.manage", () => {
    expect(
      availableActions({ status: "trialing", provider: "none" }, false, ["billing.view"]),
    ).toEqual([]);
    expect(availableActions(null, false, manage)).toEqual([]);
  });

  it("manages no-card trials directly", () => {
    expect(availableActions({ status: "trialing", provider: "none" }, false, manage)).toEqual([
      "extend-trial",
      "end-trial",
      "suspend",
      "grant-complimentary",
      "set-limit",
    ]);
    expect(availableActions({ status: "expired", provider: "none" }, false, manage)).toContain(
      "start-trial",
    );
  });

  it("never offers trial or suspend changes for card subscriptions", () => {
    const actions = availableActions({ status: "active", provider: "stripe" }, false, manage);
    expect(actions).not.toContain("extend-trial");
    expect(actions).not.toContain("suspend");
    expect(actions).toEqual(["grant-complimentary", "set-limit"]);
  });

  it("reactivates suspended subscriptions and revokes active grants", () => {
    expect(availableActions({ status: "paused", provider: "none" }, true, manage)).toEqual([
      "reactivate",
      "revoke-complimentary",
      "set-limit",
    ]);
  });

  it("flags paid provider overlap for complimentary grants", () => {
    expect(paidProviderOverlap({ status: "active", provider: "razorpay" })).toBe(true);
    expect(paidProviderOverlap({ status: "cancelled", provider: "stripe" })).toBe(false);
    expect(paidProviderOverlap({ status: "active", provider: "none" })).toBe(false);
  });
});

describe("helpers", () => {
  it("labels statuses for people", () => {
    expect(statusLabel("past_due")).toBe("Payment overdue");
    expect(statusLabel("paused")).toBe("Suspended");
    expect(statusLabel("something_new")).toBe("something new");
  });

  it("counts whole days until a date", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(daysUntil("2026-12-03T12:00:00Z", now)).toBe(3);
    expect(daysUntil("2026-11-29T12:00:00Z", now)).toBe(-1);
    expect(daysUntil(null, now)).toBeNull();
    expect(daysUntil("not a date", now)).toBeNull();
  });
});
