import type { Money } from "./types";

function isMoney(value: unknown): value is Money {
  return (
    typeof value === "object" &&
    value !== null &&
    Number.isSafeInteger((value as Money).minor) &&
    typeof (value as Money).currency === "string"
  );
}

/** Readable text for an extracted field value: money as "INR 7,198.00", never raw JSON. */
export function formatExtractedValue(value: unknown): string {
  if (isMoney(value)) {
    const currency = value.currency.toUpperCase();
    try {
      const format = new Intl.NumberFormat("en", { style: "currency", currency });
      const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
      const amount = value.minor / 10 ** digits;
      const number = new Intl.NumberFormat("en", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(amount);
      return `${currency} ${number}`;
    } catch {
      return `${currency} ${(value.minor / 100).toFixed(2)}`;
    }
  }
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}
