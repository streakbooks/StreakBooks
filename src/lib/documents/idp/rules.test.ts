import { describe, expect, it } from "vitest";
import { parseIdpRulesJson } from "./rules";

const validRule = {
  id: "harbor-office",
  name: "Harbor office supplies",
  enabled: true,
  when: { field: "supplier", operator: "contains", value: "Harbor" },
  then: { action: "suggest_gl", value: "account-123" },
};

describe("organisation IDP rule parsing", () => {
  it("accepts a bounded declarative rule and an empty default", () => {
    expect(parseIdpRulesJson("[]")).toMatchObject({ rules: [], error: null });
    expect(parseIdpRulesJson(JSON.stringify([validRule]))).toMatchObject({
      rules: [validRule],
      error: null,
    });
  });

  it("rejects invalid JSON, unknown actions, script-like operators and oversized settings", () => {
    expect(parseIdpRulesJson("not-json").error).toContain("valid JSON");
    expect(parseIdpRulesJson("x".repeat(16_001)).error).toContain("16 KB");
    expect(
      parseIdpRulesJson(
        JSON.stringify([{ ...validRule, when: { ...validRule.when, operator: "eval" } }]),
      ).error,
    ).toBeTruthy();
    expect(
      parseIdpRulesJson(
        JSON.stringify([{ ...validRule, then: { action: "execute", value: "globalThis.x=1" } }]),
      ).error,
    ).toBeTruthy();
  });

  it("requires numeric total comparisons and caps each organisation at twenty rules", () => {
    expect(
      parseIdpRulesJson(
        JSON.stringify([
          { ...validRule, when: { field: "supplier", operator: "greater_than", value: 10 } },
        ]),
      ).error,
    ).toContain("total in minor units");
    expect(
      parseIdpRulesJson(
        JSON.stringify(
          Array.from({ length: 21 }, (_, i) => ({
            ...validRule,
            id: `rule-${i}`,
          })),
        ),
      ).error,
    ).toBeTruthy();
  });

  it("bounds tax suggestions to rates from zero through one hundred", () => {
    for (const value of [-0.01, 100.01]) {
      expect(
        parseIdpRulesJson(
          JSON.stringify([{ ...validRule, then: { action: "set_tax_rate", value } }]),
        ).error,
      ).toContain("0 to 100");
    }
  });
});
