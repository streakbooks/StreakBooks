import type { ExtractedLineItem } from "./types";

export type MappedDocumentLine = {
  description: string;
  quantity: string;
  unitPriceMinor?: number;
  taxRateBps?: number;
  needsReview: boolean;
};

/** Map only evidence-backed values that are safe to place in a purchase draft. */
export function mapExtractedPurchaseLines(
  items: ExtractedLineItem[],
  currency: string,
): MappedDocumentLine[] {
  const expectedCurrency = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(expectedCurrency)) return [];

  return items.slice(0, 200).flatMap((item) => {
    const description = item.description.value.trim().slice(0, 2000);
    if (!description) return [];

    const rawQuantity = item.quantity?.value;
    const quantity =
      typeof rawQuantity === "number" &&
      Number.isFinite(rawQuantity) &&
      rawQuantity > 0 &&
      rawQuantity <= 1_000_000_000 &&
      Math.abs(rawQuantity - Number(rawQuantity.toFixed(6))) < 1e-7
        ? rawQuantity
        : 1;

    const price = item.unitPrice?.value;
    const unitPriceMinor =
      price &&
      price.currency.toUpperCase() === expectedCurrency &&
      Number.isSafeInteger(price.minor) &&
      price.minor >= 0
        ? price.minor
        : undefined;

    const rawTaxRate = item.taxRate?.value;
    const taxRateBps =
      typeof rawTaxRate === "number" &&
      Number.isFinite(rawTaxRate) &&
      rawTaxRate >= 0 &&
      rawTaxRate <= 100
        ? Math.round(rawTaxRate * 100)
        : undefined;

    const confidenceNeedsReview =
      item.description.confidence < 0.85 ||
      (item.quantity !== undefined && item.quantity.confidence < 0.85) ||
      (item.unitPrice !== undefined && item.unitPrice.confidence < 0.85) ||
      (item.taxRate !== undefined && item.taxRate.confidence < 0.85);

    return [
      {
        description,
        quantity: String(quantity),
        ...(unitPriceMinor === undefined ? {} : { unitPriceMinor }),
        ...(taxRateBps === undefined ? {} : { taxRateBps }),
        needsReview:
          confidenceNeedsReview || unitPriceMinor === undefined || item.quantity === undefined,
      },
    ];
  });
}
