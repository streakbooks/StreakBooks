import type { InvoiceExtraction, IdpException } from "./types";

/** A small safe rule language: string operators and explicit actions, never JavaScript evaluation. */
export type IdpRule = {
  id: string;
  name: string;
  enabled: boolean;
  when: {
    field: "supplier" | "reference" | "kind" | "currency" | "totalMinor";
    operator: "contains" | "equals" | "starts_with" | "greater_than" | "less_than";
    value: string | number;
  };
  then: { action: "suggest_gl" | "set_tax_rate" | "flag_review"; value: string | number };
};
export type RuleResult = {
  glAccountId?: string;
  taxRate?: number;
  exceptions: IdpException[];
  appliedRuleIds: string[];
};

export function applyIdpRules(extraction: InvoiceExtraction, rules: IdpRule[]): RuleResult {
  const output: RuleResult = { exceptions: [], appliedRuleIds: [] };
  for (const rule of rules) {
    if (!rule.enabled || !/^[a-z0-9][a-z0-9_-]{1,63}$/i.test(rule.id)) continue;
    const field =
      rule.when.field === "supplier"
        ? extraction.supplier?.value
        : rule.when.field === "reference"
          ? extraction.reference?.value
          : rule.when.field === "kind"
            ? extraction.kind.value
            : rule.when.field === "currency"
              ? extraction.currency?.value
              : extraction.total?.value.minor;
    if (field === undefined) continue;
    const text = String(field).normalize("NFKC").toLocaleLowerCase();
    const expected = String(rule.when.value).normalize("NFKC").toLocaleLowerCase();
    const matched =
      rule.when.operator === "contains"
        ? text.includes(expected)
        : rule.when.operator === "equals"
          ? text === expected
          : rule.when.operator === "starts_with"
            ? text.startsWith(expected)
            : rule.when.operator === "greater_than"
              ? Number(field) > Number(rule.when.value)
              : Number(field) < Number(rule.when.value);
    if (!matched) continue;
    output.appliedRuleIds.push(rule.id);
    if (
      rule.then.action === "suggest_gl" &&
      typeof rule.then.value === "string" &&
      rule.then.value.length <= 100
    )
      output.glAccountId ??= rule.then.value;
    if (
      rule.then.action === "set_tax_rate" &&
      typeof rule.then.value === "number" &&
      rule.then.value >= 0 &&
      rule.then.value <= 100
    )
      output.taxRate ??= rule.then.value;
    if (rule.then.action === "flag_review")
      output.exceptions.push({
        code: `rule_${rule.id}`,
        severity: "review",
        message: `Review required by rule: ${rule.name.slice(0, 100)}.`,
      });
  }
  return output;
}
