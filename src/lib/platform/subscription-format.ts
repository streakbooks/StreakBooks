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

/**
 * The price line under the plan name. A trial or complimentary subscription has no charged price
 * yet, so say why instead of showing a bare dash.
 */
export function subscriptionPriceLine(sub: {
  unitAmountMinor: number | null;
  currency: string | null;
  billingInterval: string | null;
  status: string;
  complimentaryGrant: boolean;
}): string {
  const price = formatPrice(sub.unitAmountMinor, sub.currency, sub.billingInterval);
  if (price !== "—") return price;
  if (sub.complimentaryGrant) return "Complimentary: no charge";
  if (sub.status === "trialing") return "Free trial: price is set when they subscribe";
  return "No price recorded";
}
