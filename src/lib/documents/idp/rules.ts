import type { InvoiceExtraction, IdpException } from "./types";
import { z } from "zod";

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

const whenSchema = z.object({
  field: z.enum(["supplier", "reference", "kind", "currency", "totalMinor"]),
  operator: z.enum(["contains", "equals", "starts_with", "greater_than", "less_than"]),
  value: z.union([z.string().trim().min(1).max(120), z.number().finite()]),
});

const thenSchema = z.object({
  action: z.enum(["suggest_gl", "set_tax_rate", "flag_review"]),
  value: z.union([z.string().trim().max(120), z.number().finite()]),
});

export const idpRuleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/i),
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean(),
    when: whenSchema,
    then: thenSchema,
  })
  .superRefine((rule, context) => {
    const numericOperator =
      rule.when.operator === "greater_than" || rule.when.operator === "less_than";
    if (
      numericOperator &&
      (rule.when.field !== "totalMinor" || typeof rule.when.value !== "number")
    ) {
      context.addIssue({
        code: "custom",
        path: ["when", "value"],
        message: "Numeric comparisons require the document total in minor units.",
      });
    }
    if (
      rule.then.action === "suggest_gl" &&
      (typeof rule.then.value !== "string" || !rule.then.value)
    ) {
      context.addIssue({
        code: "custom",
        path: ["then", "value"],
        message: "Choose an account identifier for a ledger suggestion.",
      });
    }
    if (
      rule.then.action === "set_tax_rate" &&
      (typeof rule.then.value !== "number" || rule.then.value < 0 || rule.then.value > 100)
    ) {
      context.addIssue({
        code: "custom",
        path: ["then", "value"],
        message: "Tax rates must be from 0 to 100 percent.",
      });
    }
    if (rule.then.action === "flag_review" && typeof rule.then.value !== "string") {
      context.addIssue({
        code: "custom",
        path: ["then", "value"],
        message: "Enter a short review note.",
      });
    }
  });

export const idpRulesSchema = z.array(idpRuleSchema).max(20);
export type IdpRulesParseResult = { rules: IdpRule[]; error: string | null };

export function parseIdpRulesJson(value: unknown): IdpRulesParseResult {
  if (value == null || value === "") return { rules: [], error: null };
  if (typeof value !== "string" || value.length > 16_000) {
    return { rules: [], error: "Rules must be a JSON string no larger than 16 KB." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return { rules: [], error: "Rules must contain valid JSON." };
  }
  const result = idpRulesSchema.safeParse(parsed);
  return result.success
    ? { rules: result.data, error: null }
    : {
        rules: [],
        error: result.error.issues[0]?.message ?? "One or more document rules are invalid.",
      };
}
export type RuleResult = {
  glAccountId?: string;
  taxRate?: number;
  exceptions: IdpException[];
  appliedRuleIds: string[];
};

export function applyIdpRules(extraction: InvoiceExtraction, rules: IdpRule[]): RuleResult {
  const output: RuleResult = { exceptions: [], appliedRuleIds: [] };
  for (const candidate of rules.slice(0, 20)) {
    const parsedRule = idpRuleSchema.safeParse(candidate);
    if (!parsedRule.success) continue;
    const rule = parsedRule.data;
    if (!rule.enabled) continue;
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
        message: `Review required by rule: ${rule.name}${rule.then.value ? ` — ${rule.then.value}` : ""}.`,
      });
  }
  return output;
}
