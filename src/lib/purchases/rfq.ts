import { validatePurchaseOrderLines, type PurchaseOrderLineInput } from "./purchase-order";
import { sumLines } from "./line-math";

export type PurchaseRfqStatus = "draft" | "open" | "awarded" | "cancelled";
export type PurchaseRfqQuoteStatus =
  "awaiting_response" | "quoted" | "declined" | "selected" | "not_selected";

export type PurchaseRfqLine = PurchaseOrderLineInput;
export type PurchaseRfqQuotedLine = {
  unitPriceMinor: number;
  discountMinor?: number;
  taxRateBps?: number;
};
export type PurchaseRfqQuote = {
  id: string;
  supplierId: string;
  supplierName: string;
  currencyCode: string;
  status: PurchaseRfqQuoteStatus;
  deliveryDate: string | null;
  validUntil: string | null;
  lines: PurchaseRfqQuotedLine[];
};
export type ComparedPurchaseRfqQuote = PurchaseRfqQuote & {
  subtotalMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  deltaFromLowestMinor: bigint;
};

function validIsoDate(value: string | null, label: string): string | null {
  if (value === null) return null;
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(`${value}T12:00:00Z`)) ||
    new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`${label} must be a valid calendar date`);
  }
  return value;
}

/**
 * Rebuilds every supplier quote against the requisition's approved quantity and coding.
 * The supplier controls unit prices and tax rates; they cannot change the scope or ledger account.
 */
export function comparePurchaseRfqQuotes(input: {
  currencyCode: string;
  requestedLines: PurchaseRfqLine[];
  quotes: PurchaseRfqQuote[];
  asOf: string;
}): ComparedPurchaseRfqQuote[] {
  const currencyCode = input.currencyCode.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error("Choose a valid RFQ currency");
  const asOf = validIsoDate(input.asOf, "Comparison date")!;
  const requestedLines = validatePurchaseOrderLines(input.requestedLines);
  const seen = new Set<string>();
  const compared = input.quotes.flatMap((quote) => {
    if (seen.has(quote.id)) throw new Error("Each supplier quote can appear only once");
    seen.add(quote.id);
    if (quote.status !== "quoted") return [];
    if (quote.currencyCode.trim().toUpperCase() !== currencyCode)
      throw new Error(`${quote.supplierName}'s quote uses a different currency`);
    if (quote.lines.length !== requestedLines.length)
      throw new Error(`${quote.supplierName}'s quote does not cover every requested line`);
    const deliveryDate = validIsoDate(quote.deliveryDate, "Delivery date");
    const validUntil = validIsoDate(quote.validUntil, "Quote expiry date");
    if (validUntil && validUntil < asOf) return [];
    const lineInputs = requestedLines.map((line, index) => ({
      description: line.description,
      accountId: line.accountId,
      quantity: line.quantity,
      unitPriceMinor: quote.lines[index]!.unitPriceMinor,
      discountMinor: quote.lines[index]!.discountMinor ?? 0,
      taxRateBps: quote.lines[index]!.taxRateBps ?? line.taxRateBps ?? 0,
    }));
    const calculated = validatePurchaseOrderLines(lineInputs);
    const total = sumLines(calculated);
    return [
      {
        ...quote,
        currencyCode,
        deliveryDate,
        validUntil,
        subtotalMinor: total.subtotal_minor,
        taxMinor: total.tax_minor,
        totalMinor: total.total_minor,
        deltaFromLowestMinor: 0n,
      },
    ];
  });
  compared.sort((a, b) => {
    if (a.totalMinor !== b.totalMinor) return a.totalMinor < b.totalMinor ? -1 : 1;
    if (a.deliveryDate !== b.deliveryDate) {
      if (!a.deliveryDate) return 1;
      if (!b.deliveryDate) return -1;
      return a.deliveryDate.localeCompare(b.deliveryDate);
    }
    return a.id.localeCompare(b.id);
  });
  const lowest = compared[0]?.totalMinor ?? 0n;
  return compared.map((quote) => ({
    ...quote,
    deltaFromLowestMinor: quote.totalMinor - lowest,
  }));
}

/**
 * Awarding is an explicit user decision. This helper only applies the status transition;
 * the database workflow must atomically create the PO and persist the award.
 */
export function awardPurchaseRfqQuote(input: {
  status: PurchaseRfqStatus;
  quotes: PurchaseRfqQuote[];
  quoteId: string;
}): PurchaseRfqQuote[] {
  if (input.status !== "open") throw new Error("Only an open RFQ can be awarded");
  if (input.quotes.filter((quote) => quote.status === "selected").length > 0)
    throw new Error("This RFQ already has an awarded quote");
  if (!input.quotes.some((quote) => quote.id === input.quoteId && quote.status === "quoted"))
    throw new Error("Choose a valid supplier quote before awarding the RFQ");
  return input.quotes.map((quote) =>
    quote.id === input.quoteId
      ? { ...quote, status: "selected" }
      : quote.status === "quoted"
        ? { ...quote, status: "not_selected" }
        : quote,
  );
}
