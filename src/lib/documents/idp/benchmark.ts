import { extractAccountingDocument } from "./engine";
import type { InvoiceExtraction, OcrResult, SupplierProfile } from "./types";

export type IdpBenchmarkCase = {
  id: string;
  ocr: OcrResult[];
  expected: {
    kind?: string;
    supplier?: string;
    reference?: string;
    issueDate?: string;
    currency?: string;
    totalMinor?: number;
    lineItemCount?: number;
    lineItems?: string[];
  };
};
export type IdpBenchmarkReport = {
  caseCount: number;
  completed: number;
  failed: number;
  fieldCount: number;
  fieldCorrect: number;
  fieldAccuracy: number;
  lineItemExpected: number;
  lineItemExtracted: number;
  lineItemCorrect: number;
  lineItemPrecision: number | null;
  lineItemRecall: number | null;
  latencyMs: { p50: number; p95: number; max: number };
  cases: Array<{ id: string; latencyMs: number; fields: Record<string, boolean>; error?: string }>;
};

/** Reproducible corpus scoring; callers own fixture rights and gold-label quality. */
export function benchmarkIdp(
  cases: IdpBenchmarkCase[],
  profiles: SupplierProfile[] = [],
  now = () => performance.now(),
): IdpBenchmarkReport {
  const perCase: IdpBenchmarkReport["cases"] = [];
  let fieldCount = 0,
    fieldCorrect = 0,
    lineItemExpected = 0,
    lineItemExtracted = 0,
    lineItemCorrect = 0,
    completed = 0,
    failed = 0;
  for (const item of cases) {
    const start = now();
    try {
      const result: InvoiceExtraction = extractAccountingDocument(item.ocr, profiles);
      const latencyMs = Math.max(0, now() - start);
      const actual: Record<string, unknown> = {
        kind: result.kind.value,
        supplier: result.supplier?.value,
        reference: result.reference?.value,
        issueDate: result.issueDate?.value,
        currency: result.currency?.value,
        totalMinor: result.total?.value.minor,
      };
      const fields: Record<string, boolean> = {};
      for (const [key, expected] of Object.entries(item.expected)) {
        if (key === "lineItemCount" || key === "lineItems") continue;
        fields[key] = actual[key] === expected;
        fieldCount++;
        if (fields[key]) fieldCorrect++;
      }
      const expectedRows = item.expected.lineItems?.length ?? item.expected.lineItemCount ?? 0;
      lineItemExpected += expectedRows;
      lineItemExtracted += result.lineItems.length;
      if (item.expected.lineItems) {
        const remaining = new Set(
          result.lineItems.map((row, index) => `${index}:${normalize(row.description.value)}`),
        );
        for (const expected of item.expected.lineItems) {
          const match = [...remaining].find(
            (row) => normalize(row.split(":").slice(1).join(":")) === normalize(expected),
          );
          if (match) {
            lineItemCorrect++;
            remaining.delete(match);
          }
        }
      } else {
        lineItemCorrect += Math.min(expectedRows, result.lineItems.length);
      }
      completed++;
      perCase.push({ id: item.id, latencyMs, fields });
    } catch (error) {
      failed++;
      perCase.push({
        id: item.id,
        latencyMs: Math.max(0, now() - start),
        fields: {},
        error: error instanceof Error ? error.message.slice(0, 200) : "Unknown extraction error",
      });
    }
  }
  const latencies = perCase.map((x) => x.latencyMs).sort((a, b) => a - b);
  const percentile = (p: number) =>
    latencies.length
      ? latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * p) - 1)]!
      : 0;
  return {
    caseCount: cases.length,
    completed,
    failed,
    fieldCount,
    fieldCorrect,
    fieldAccuracy: fieldCount ? fieldCorrect / fieldCount : 0,
    lineItemExpected,
    lineItemExtracted,
    lineItemCorrect,
    lineItemPrecision: lineItemExtracted ? lineItemCorrect / lineItemExtracted : null,
    lineItemRecall: lineItemExpected ? lineItemCorrect / lineItemExpected : null,
    latencyMs: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
    cases: perCase,
  };
}

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
