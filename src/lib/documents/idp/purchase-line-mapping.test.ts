import { describe, expect, it } from "vitest";
import type { ExtractedLineItem } from "./types";
import { mapExtractedPurchaseLines } from "./purchase-line-mapping";

function line(overrides: Partial<ExtractedLineItem> = {}): ExtractedLineItem {
  return {
    description: { value: "Printer paper", confidence: 0.98, evidence: [], method: "table-row" },
    quantity: { value: 2, confidence: 0.95, evidence: [], method: "table-column" },
    unitPrice: {
      value: { minor: 1250, currency: "GBP" },
      confidence: 0.96,
      evidence: [],
      method: "table-row",
    },
    ...overrides,
  };
}

describe("mapExtractedPurchaseLines", () => {
  it("maps evidence-backed values without changing currency precision", () => {
    expect(mapExtractedPurchaseLines([line()], "GBP")).toEqual([
      {
        description: "Printer paper",
        quantity: "2",
        unitPriceMinor: 1250,
        needsReview: false,
      },
    ]);
  });

  it("leaves monetary values blank when the extracted currency differs", () => {
    const result = mapExtractedPurchaseLines([line()], "USD");
    expect(result[0]).toMatchObject({
      description: "Printer paper",
      quantity: "2",
      needsReview: true,
    });
    expect(result[0]).not.toHaveProperty("unitPriceMinor");
  });

  it("uses a safe default quantity and flags low-confidence or incomplete rows", () => {
    const item = line({
      unitPrice: {
        value: { minor: 500, currency: "GBP" },
        confidence: 0.5,
        evidence: [],
        method: "table-row",
      },
    });
    delete item.quantity;
    const result = mapExtractedPurchaseLines([item], "GBP");
    expect(result[0]).toMatchObject({ quantity: "1", unitPriceMinor: 500, needsReview: true });
  });

  it("rejects invalid currencies, empty descriptions, and unsafe amounts", () => {
    expect(mapExtractedPurchaseLines([line()], "£")).toEqual([]);
    expect(
      mapExtractedPurchaseLines(
        [line({ description: { ...line().description, value: " " } })],
        "GBP",
      ),
    ).toEqual([]);
    const unsafe = line({
      unitPrice: {
        value: { minor: Number.MAX_SAFE_INTEGER + 1, currency: "GBP" },
        confidence: 1,
        evidence: [],
        method: "table-row",
      },
    });
    expect(mapExtractedPurchaseLines([unsafe], "GBP")[0]).not.toHaveProperty("unitPriceMinor");
  });
});
