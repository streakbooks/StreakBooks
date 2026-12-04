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
  /** Predicted rows for cases with identity-labelled line-item gold data. */
  lineItemExtracted: number;
  /** Predicted rows across all successfully extracted cases, including count-only labels. */
  lineItemExtractedTotal: number;
  lineItemCorrect: number;
  lineItemCountCases: number;
  lineItemCountCorrect: number;
  lineItemCountAccuracy: number | null;
  lineItemPrecision: number | null;
  lineItemRecall: number | null;
  latencyMs: { p50: number; p95: number; max: number };
  calibration: {
    sampleCount: number;
    brierScore: number;
    expectedCalibrationError: number;
    bins: Array<{
      lower: number;
      upper: number;
      count: number;
      meanConfidence: number;
      accuracy: number;
    }>;
  };
  cases: Array<{
    id: string;
    latencyMs: number;
    fields: Record<string, boolean>;
    confidences: Record<string, number>;
    error?: string;
  }>;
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
    lineItemExtractedTotal = 0,
    lineItemCorrect = 0,
    lineItemCountCases = 0,
    lineItemCountCorrect = 0,
    completed = 0,
    failed = 0;
  const calibrationSamples: Array<{ confidence: number; correct: boolean }> = [];
  for (const item of cases) {
    const start = now();
    const expectedFields = Object.entries(item.expected).filter(
      ([key]) => key !== "lineItemCount" && key !== "lineItems",
    );
    fieldCount += expectedFields.length;
    const expectedRows = item.expected.lineItems?.length ?? 0;
    lineItemExpected += expectedRows;
    if (item.expected.lineItemCount !== undefined) lineItemCountCases++;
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
      const confidences: Record<string, number> = {};
      const extractedConfidence: Record<string, number> = {
        kind: result.kind.confidence,
        supplier: result.supplier?.confidence ?? 0,
        reference: result.reference?.confidence ?? 0,
        issueDate: result.issueDate?.confidence ?? 0,
        currency: result.currency?.confidence ?? 0,
        totalMinor: result.total?.confidence ?? 0,
      };
      for (const [key, expected] of expectedFields) {
        fields[key] = actual[key] === expected;
        const confidence = clampConfidence(extractedConfidence[key] ?? 0);
        confidences[key] = confidence;
        calibrationSamples.push({ confidence, correct: fields[key]! });
        if (fields[key]) fieldCorrect++;
      }
      lineItemExtractedTotal += result.lineItems.length;
      if (item.expected.lineItems) {
        lineItemExtracted += result.lineItems.length;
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
      } else if (item.expected.lineItemCount !== undefined) {
        if (result.lineItems.length === item.expected.lineItemCount) lineItemCountCorrect++;
      }
      completed++;
      perCase.push({ id: item.id, latencyMs, fields, confidences });
    } catch (error) {
      failed++;
      const fields = Object.fromEntries(expectedFields.map(([key]) => [key, false]));
      const confidences = Object.fromEntries(expectedFields.map(([key]) => [key, 0]));
      for (const _ of expectedFields) calibrationSamples.push({ confidence: 0, correct: false });
      perCase.push({
        id: item.id,
        latencyMs: Math.max(0, now() - start),
        fields,
        confidences,
        error: error instanceof Error ? error.message.slice(0, 200) : "Unknown extraction error",
      });
    }
  }
  const latencies = perCase.map((x) => x.latencyMs).sort((a, b) => a - b);
  const percentile = (p: number) =>
    latencies.length
      ? latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * p) - 1)]!
      : 0;
  const bins = Array.from({ length: 10 }, (_, index) => {
    const lower = index / 10;
    const upper = (index + 1) / 10;
    const samples = calibrationSamples.filter(
      ({ confidence }) =>
        confidence >= lower && (index === 9 ? confidence <= upper : confidence < upper),
    );
    return {
      lower,
      upper,
      count: samples.length,
      meanConfidence: mean(samples.map((sample) => sample.confidence)),
      accuracy: mean(samples.map((sample) => Number(sample.correct))),
    };
  });
  const calibration = {
    sampleCount: calibrationSamples.length,
    brierScore: mean(
      calibrationSamples.map(({ confidence, correct }) => (confidence - Number(correct)) ** 2),
    ),
    expectedCalibrationError:
      calibrationSamples.length === 0
        ? 0
        : bins.reduce(
            (sum, bin) =>
              sum +
              (bin.count / calibrationSamples.length) * Math.abs(bin.meanConfidence - bin.accuracy),
            0,
          ),
    bins,
  };
  return {
    caseCount: cases.length,
    completed,
    failed,
    fieldCount,
    fieldCorrect,
    fieldAccuracy: fieldCount ? fieldCorrect / fieldCount : 0,
    lineItemExpected,
    lineItemExtracted,
    lineItemExtractedTotal,
    lineItemCorrect,
    lineItemCountCases,
    lineItemCountCorrect,
    lineItemCountAccuracy: lineItemCountCases ? lineItemCountCorrect / lineItemCountCases : null,
    lineItemPrecision: lineItemExtracted ? lineItemCorrect / lineItemExtracted : null,
    lineItemRecall: lineItemExpected ? lineItemCorrect / lineItemExpected : null,
    latencyMs: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
    calibration,
    cases: perCase,
  };
}

function clampConfidence(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function normalize(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
