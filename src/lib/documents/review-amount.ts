/**
 * The review form stores totals in minor units (paise, cents) but people type and read the
 * amount printed on the document ("7198.00"). These helpers convert exactly, without floats.
 */
export function currencyDigits(currency: string | null | undefined): number {
  const code = (currency ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return 2;
  try {
    return (
      new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

export function minorToAmountText(minor: number | null, currency: string | null | undefined) {
  if (minor === null || !Number.isSafeInteger(minor) || minor < 0) return "";
  const digits = currencyDigits(currency);
  if (digits === 0) return String(minor);
  const text = String(minor).padStart(digits + 1, "0");
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/** "7198", "7198.5", "7,198.00" → minor units; null for empty; undefined when not a valid amount. */
export function amountTextToMinor(
  text: string,
  currency: string | null | undefined,
): number | null | undefined {
  const clean = text.trim().replaceAll(",", "");
  if (clean === "") return null;
  const digits = currencyDigits(currency);
  const pattern = digits === 0 ? /^(\d+)$/ : new RegExp(`^(\\d+)(?:\\.(\\d{0,${digits}}))?$`);
  const match = pattern.exec(clean);
  if (!match) return undefined;
  const minor = Number(`${match[1]}${(match[2] ?? "").padEnd(digits, "0")}`);
  return Number.isSafeInteger(minor) ? minor : undefined;
}
