import { useId } from "react";
import { Plus, Trash2 } from "lucide-react";
import { parseIdpRulesJson, type IdpRule } from "@/lib/documents/idp/rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const FIELDS: Array<{ value: IdpRule["when"]["field"]; label: string }> = [
  { value: "supplier", label: "Supplier" },
  { value: "reference", label: "Invoice reference" },
  { value: "kind", label: "Document type" },
  { value: "currency", label: "Currency" },
  { value: "totalMinor", label: "Total (minor units)" },
];

const OPERATORS: Array<{ value: IdpRule["when"]["operator"]; label: string }> = [
  { value: "contains", label: "Contains" },
  { value: "equals", label: "Equals" },
  { value: "starts_with", label: "Starts with" },
  { value: "greater_than", label: "Greater than" },
  { value: "less_than", label: "Less than" },
];

const ACTIONS: Array<{ value: IdpRule["then"]["action"]; label: string }> = [
  { value: "suggest_gl", label: "Suggest ledger account" },
  { value: "set_tax_rate", label: "Suggest tax rate" },
  { value: "flag_review", label: "Require manual review" },
];

function newRule(index: number): IdpRule {
  return {
    id: `capture-rule-${Date.now().toString(36)}-${index + 1}`,
    name: "New capture rule",
    enabled: true,
    when: { field: "supplier", operator: "contains", value: "" },
    then: { action: "flag_review", value: "Review this document before saving." },
  };
}

export function IdpRulesEditor({
  value,
  disabled,
  error,
  onChange,
}: {
  value: string;
  disabled: boolean;
  error?: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const parsed = parseIdpRulesJson(value);
  const rules = parsed.error ? null : parsed.rules;
  const update = (index: number, patch: Partial<IdpRule>) => {
    if (!rules) return;
    onChange(
      JSON.stringify(rules.map((rule, row) => (row === index ? { ...rule, ...patch } : rule))),
    );
  };

  return (
    <fieldset disabled={disabled} className="space-y-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">Document capture rules</legend>
      <p className="text-xs text-muted-foreground">
        Rules run after local extraction. GL and tax outcomes are suggestions, and review rules add
        a warning. They never change tax codes, save a bill, approve a document or post a journal.
      </p>
      {rules ? (
        rules.map((rule, index) => {
          const rowId = `${id}-rule-${index}`;
          const numericMatch =
            rule.when.operator === "greater_than" || rule.when.operator === "less_than";
          return (
            <section key={rule.id || rowId} className="space-y-3 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Switch
                    id={`${rowId}-enabled`}
                    checked={Boolean(rule.enabled)}
                    onCheckedChange={(enabled) => update(index, { enabled })}
                    aria-label={`Enable rule ${index + 1}`}
                  />
                  <Label htmlFor={`${rowId}-name`}>Rule {index + 1}</Label>
                  <Input
                    id={`${rowId}-name`}
                    className="max-w-xs"
                    value={rule.name ?? ""}
                    maxLength={100}
                    onChange={(event) => update(index, { name: event.target.value })}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove rule ${index + 1}`}
                  onClick={() => onChange(JSON.stringify(rules.filter((_, row) => row !== index)))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${rowId}-field`}>When field</Label>
                  <Select
                    value={rule.when?.field ?? "supplier"}
                    onValueChange={(field: IdpRule["when"]["field"]) =>
                      update(index, { when: { ...rule.when, field } })
                    }
                  >
                    <SelectTrigger id={`${rowId}-field`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {/* lookup-fixed-enum: IDP rule condition fields are a small fixed schema list. */}
                      {FIELDS.map((field) => (
                        <SelectItem key={field.value} value={field.value}>
                          {field.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${rowId}-operator`}>Operator</Label>
                  <Select
                    value={rule.when?.operator ?? "contains"}
                    onValueChange={(operator: IdpRule["when"]["operator"]) =>
                      update(index, {
                        when: {
                          ...rule.when,
                          operator,
                          value:
                            operator === "greater_than" || operator === "less_than"
                              ? Number(rule.when.value) || 0
                              : String(rule.when.value ?? ""),
                        },
                      })
                    }
                  >
                    <SelectTrigger id={`${rowId}-operator`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {/* lookup-fixed-enum: IDP rule operators are a small fixed schema list. */}
                      {OPERATORS.map((operator) => (
                        <SelectItem key={operator.value} value={operator.value}>
                          {operator.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${rowId}-match`}>Match value</Label>
                  <Input
                    id={`${rowId}-match`}
                    inputMode={numericMatch ? "numeric" : undefined}
                    value={String(rule.when?.value ?? "")}
                    maxLength={120}
                    onChange={(event) =>
                      update(index, {
                        when: {
                          ...rule.when,
                          value: numericMatch
                            ? event.target.value.trim() === ""
                              ? ""
                              : Number(event.target.value)
                            : event.target.value,
                        },
                      })
                    }
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${rowId}-action`}>Then suggest</Label>
                  <Select
                    value={rule.then?.action ?? "flag_review"}
                    onValueChange={(action: IdpRule["then"]["action"]) =>
                      update(index, {
                        then: {
                          action,
                          value:
                            action === "set_tax_rate"
                              ? Number(rule.then.value) || 0
                              : action === "flag_review"
                                ? "Review this document before saving."
                                : "",
                        },
                      })
                    }
                  >
                    <SelectTrigger id={`${rowId}-action`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {/* lookup-fixed-enum: IDP rule actions are a small fixed schema list. */}
                      {ACTIONS.map((action) => (
                        <SelectItem key={action.value} value={action.value}>
                          {action.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${rowId}-action-value`}>
                    {rule.then?.action === "set_tax_rate"
                      ? "Tax rate (%)"
                      : rule.then?.action === "suggest_gl"
                        ? "Ledger account ID"
                        : "Review note"}
                  </Label>
                  <Input
                    id={`${rowId}-action-value`}
                    inputMode={rule.then?.action === "set_tax_rate" ? "decimal" : undefined}
                    value={String(rule.then?.value ?? "")}
                    maxLength={120}
                    onChange={(event) =>
                      update(index, {
                        then: {
                          ...rule.then,
                          value:
                            rule.then?.action === "set_tax_rate"
                              ? event.target.value.trim() === ""
                                ? ""
                                : Number(event.target.value)
                              : event.target.value,
                        },
                      })
                    }
                  />
                </div>
              </div>
            </section>
          );
        })
      ) : (
        <div className="space-y-2 rounded-md border border-destructive/40 p-3">
          <p role="alert" className="text-sm text-destructive">
            Saved rules are malformed and won’t run. {parsed.error} Replace them with a fresh rule
            set.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => onChange("[]")}>
            Reset to no rules
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!rules || rules.length >= 20}
        onClick={() => rules && onChange(JSON.stringify([...rules, newRule(rules.length)]))}
      >
        <Plus className="mr-1.5 size-4" aria-hidden="true" />
        Add rule
      </Button>
      <p className="text-xs text-muted-foreground">Up to 20 rules per organisation.</p>
    </fieldset>
  );
}
