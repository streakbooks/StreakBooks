import { describe, expect, it } from "vitest";
import { awardPurchaseRfqQuote, comparePurchaseRfqQuotes, type PurchaseRfqQuote } from "./rfq";

const requestedLines = [
  {
    description: "Laptop stand",
    accountId: "33333333-3333-4333-8333-333333333333",
    quantity: 2,
    unitPriceMinor: 0,
    taxRateBps: 2000,
  },
];
const quote = (overrides: Partial<PurchaseRfqQuote> = {}): PurchaseRfqQuote => ({
  id: "11111111-1111-4111-8111-111111111111",
  supplierId: "22222222-2222-4222-8222-222222222222",
  supplierName: "Northwind Supplies",
  currencyCode: "GBP",
  status: "quoted",
  deliveryDate: "2026-12-12",
  validUntil: "2026-12-10",
  lines: [{ unitPriceMinor: 5000 }],
  ...overrides,
});

describe("purchase RFQ quote comparison", () => {
  it("calculates tax and ranks comparable quotes by landed line total", () => {
    const result = comparePurchaseRfqQuotes({
      currencyCode: "GBP",
      requestedLines,
      asOf: "2026-12-04",
      quotes: [
        quote({
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          supplierName: "Second",
          lines: [{ unitPriceMinor: 6000 }],
        }),
        quote(),
      ],
    });
    expect(result.map((item) => item.supplierName)).toEqual(["Northwind Supplies", "Second"]);
    expect(result[0]!.subtotalMinor).toBe(10000n);
    expect(result[0]!.taxMinor).toBe(2000n);
    expect(result[0]!.totalMinor).toBe(12000n);
    expect(result[1]!.deltaFromLowestMinor).toBe(2400n);
  });

  it("uses delivery date as a tie breaker and leaves missing dates last", () => {
    const result = comparePurchaseRfqQuotes({
      currencyCode: "GBP",
      requestedLines,
      asOf: "2026-12-04",
      quotes: [
        quote({
          id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          supplierName: "Later",
          deliveryDate: "2026-12-14",
        }),
        quote({
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          supplierName: "Earlier",
          deliveryDate: "2026-12-11",
        }),
        quote({
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          supplierName: "Unspecified",
          deliveryDate: null,
        }),
      ],
    });
    expect(result.map((item) => item.supplierName)).toEqual(["Earlier", "Later", "Unspecified"]);
  });

  it("excludes invited and declined suppliers from comparison", () => {
    const result = comparePurchaseRfqQuotes({
      currencyCode: "GBP",
      requestedLines,
      asOf: "2026-12-04",
      quotes: [
        quote(),
        quote({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", status: "awaiting_response" }),
      ],
    });
    expect(result).toHaveLength(1);
  });

  it("rejects different currencies and incomplete line coverage", () => {
    for (const invalid of [quote({ currencyCode: "USD" }), quote({ lines: [] })]) {
      expect(() =>
        comparePurchaseRfqQuotes({
          currencyCode: "GBP",
          requestedLines,
          asOf: "2026-12-04",
          quotes: [invalid],
        }),
      ).toThrow();
    }
  });

  it("keeps expired offers out of the award comparison", () => {
    const result = comparePurchaseRfqQuotes({
      currencyCode: "GBP",
      requestedLines,
      asOf: "2026-12-04",
      quotes: [
        quote(),
        quote({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", validUntil: "2026-12-03" }),
      ],
    });
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe(quote().id);
  });

  it("does not allow an award from a closed RFQ or an unsubmitted quote", () => {
    expect(() =>
      awardPurchaseRfqQuote({ status: "draft", quotes: [quote()], quoteId: quote().id }),
    ).toThrow();
    expect(() =>
      awardPurchaseRfqQuote({
        status: "open",
        quotes: [quote({ status: "awaiting_response" })],
        quoteId: quote().id,
      }),
    ).toThrow();
  });

  it("marks the selected bid and closes other submitted bids", () => {
    const winner = quote();
    const other = quote({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", status: "quoted" });
    expect(
      awardPurchaseRfqQuote({ status: "open", quotes: [winner, other], quoteId: winner.id }),
    ).toMatchObject([
      { id: winner.id, status: "selected" },
      { id: other.id, status: "not_selected" },
    ]);
  });
});
