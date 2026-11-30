import { formatMinorAmount } from "@/lib/billing/domain/money";
import { formatConsoleInstant } from "./console-time";

/** A date in the viewer's locale and time zone, e.g. "3 Dec 2026". */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const value = new Date(iso);
  if (Number.isNaN(value.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(value);
}

/** Date and time with the viewer's zone, for audit and event history. */
export function formatInstant(iso: string | null | undefined): string {
  return iso ? formatConsoleInstant(iso) : "—";
}

/** Integer minor units only; amounts never pass through floating point arithmetic. */
export function formatMoney(
  amountMinor: number | string | null | undefined,
  currency: string | null | undefined,
): string {
  if (amountMinor == null || !currency) return "—";
  try {
    return formatMinorAmount(BigInt(amountMinor), currency.trim());
  } catch {
    return "—";
  }
}

export function formatPrice(
  amountMinor: number | null | undefined,
  currency: string | null | undefined,
  interval: string | null | undefined,
): string {
  const money = formatMoney(amountMinor, currency);
  if (money === "—") return money;
  return `${money} / ${interval === "year" ? "yr" : "mo"}`;
}
