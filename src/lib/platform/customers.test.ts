import { describe, expect, it } from "vitest";
import {
  alertItems,
  churnRate,
  parseCustomerDetailSearch,
  parseCustomerListSearch,
  percent,
  trialConversion,
} from "./customers";

describe("rates", () => {
  it("never divides by zero and keeps one decimal", () => {
    expect(percent(1, 0)).toBeNull();
    expect(percent(1, 3)).toBe(33.3);
    expect(percent(2, 3)).toBe(66.7);
  });
  it("measures trial conversion over trials that ended", () => {
    expect(trialConversion({ converted90: 3, expired90: 7 })).toBe(30);
    expect(trialConversion({ converted90: 0, expired90: 0 })).toBeNull();
  });
  it("measures churn against the base that existed during the window", () => {
    expect(churnRate({ paidActive: 95, cancelled30: 5 })).toBe(5);
  });
});

describe("alertItems", () => {
  const quiet = {
    openIncidents: 0,
    openAlerts: 0,
    failedJobs24h: 0,
    failedWebhooks: 0,
    pendingApprovals: null,
    openServiceCases: null,
  };
  it("omits zero and withheld counts", () => {
    expect(alertItems(quiet, 0)).toEqual([]);
  });
  it("orders serious alerts first", () => {
    const items = alertItems(
      { ...quiet, openAlerts: 2, failedWebhooks: 1, pendingApprovals: 3 },
      4,
    );
    expect(items.map((i) => i.key)).toEqual(["webhooks", "alerts", "pastDue", "approvals"]);
    expect(items[0]!.tone).toBe("danger");
  });
});

describe("search", () => {
  it("keeps valid filters and a 1-based page", () => {
    expect(
      parseCustomerListSearch({ q: " acme ", status: "suspended", industry: "retail", page: "3" }),
    ).toEqual({ q: "acme", status: "suspended", industry: "retail", page: 3 });
    expect(parseCustomerListSearch({ status: "x", industry: "Retail!", page: "-1" })).toEqual({});
    expect(parseCustomerDetailSearch({ tab: "team" })).toEqual({ tab: "team" });
    expect(parseCustomerDetailSearch({ tab: "overview" })).toEqual({});
  });
});
