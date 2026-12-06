import { z } from "zod";
import { formatFeatureLimit } from "@/lib/platform/limit-format";

/**
 * Customer-authorised commercial offers. Accepting an offer records the customer's authorisation
 * only; the change itself goes through provider checkout or the provider plan-change flow, and the
 * offer completes when provider-confirmed subscription state matches it (database trigger).
 */

export const offerStatuses = [
  "pending",
  "accepted",
  "rejected",
  "withdrawn",
  "expired",
  "completed",
] as const;
export type OfferStatus = (typeof offerStatuses)[number];
export const offerStatusLabels: Record<OfferStatus, string> = {
  pending: "Awaiting your decision",
  accepted: "Accepted — payment step pending",
  rejected: "Declined",
  withdrawn: "Withdrawn",
  expired: "Expired",
  completed: "Completed",
};
export const offerStatusStaffLabels: Record<OfferStatus, string> = {
  ...offerStatusLabels,
  pending: "Awaiting customer",
  rejected: "Declined by customer",
};
export const offerStatusBadge: Record<OfferStatus, string> = {
  pending: "pending",
  accepted: "approved",
  rejected: "declined",
  withdrawn: "cancelled",
  expired: "expired",
  completed: "active",
};

export type FeatureChange = {
  featureKey: string;
  label: string;
  change: "added" | "removed" | "limit";
  fromLimit: number | null;
  toLimit: number | null;
};
export type ProposedPrice = {
  planName: string;
  interval: "month" | "year";
  currency: string;
  amountMinor: number;
  totalMinor: number;
  tax: { label: string; taxMinor: number; mode: string } | null;
  coupon?: {
    code: string;
    discountMinor: number;
    durationType: "once" | "repeating" | "forever";
    durationMonths: number | null;
  } | null;
};
export type CommercialOffer = {
  id: string;
  companyId: string;
  planCode: string;
  planName: string | null;
  interval: "month" | "year";
  offerCode: string | null;
  title: string;
  message: string | null;
  fromPlanCode: string | null;
  fromInterval: string | null;
  status: OfferStatus;
  expiresAt: string;
  createdAt: string;
  createdByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  decidedByName: string | null;
  withdrawnAt: string | null;
  withdrawnReason: string | null;
  completedAt: string | null;
  proposed?: ProposedPrice | null;
  available?: boolean;
  unavailableReason?: string;
  featureChanges?: FeatureChange[];
};
export type CustomerOffers = {
  current: {
    planCode: string;
    planName: string | null;
    interval: "month" | "year";
    status: string;
    provider: string;
    currency: string | null;
    amountMinor: number | null;
  } | null;
  offers: CommercialOffer[];
};
export type StaffOffers = {
  canManage: boolean;
  offers: CommercialOffer[];
  plans: { code: string; name: string }[];
  promoCodes: { code: string; name: string }[];
};

const reason = z.string().trim().min(3, "Enter a reason of at least 3 characters").max(1000);
export const companyOffersInput = z.object({ companyId: z.string().uuid() }).strict();
export const decideOfferInput = z
  .object({
    id: z.string().uuid(),
    decision: z.enum(["accept", "reject"]),
    note: z.string().trim().max(1000),
  })
  .strict();
export const createOfferInput = z
  .object({
    companyId: z.string().uuid(),
    planCode: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, "Choose a plan"),
    interval: z.enum(["month", "year"]),
    offerCode: z
      .string()
      .regex(/^[A-Z0-9_-]{3,40}$/)
      .nullable(),
    title: z.string().trim().min(3, "Enter a title of at least 3 characters").max(120),
    message: z.string().trim().max(2000),
    expiresAt: z.string().datetime({ offset: true }),
    reason,
  })
  .strict();
export const withdrawOfferInput = z.object({ id: z.string().uuid(), reason }).strict();

/** Open offers come first; only one can be open per business. */
export function openOffer(offers: readonly CommercialOffer[]): CommercialOffer | null {
  return offers.find((o) => o.status === "pending" || o.status === "accepted") ?? null;
}

/** Where the customer completes an accepted offer: the existing subscription flow, pre-selected. */
export function offerCheckoutSearch(
  offer: Pick<CommercialOffer, "planCode" | "interval" | "offerCode">,
) {
  return {
    section: "subscription",
    plan: offer.planCode,
    interval: offer.interval,
    ...(offer.offerCode ? { code: offer.offerCode } : {}),
  };
}

export function describeFeatureChange(change: FeatureChange): string {
  const limit = (value: number | null) => formatFeatureLimit(change.featureKey, value);
  if (change.change === "added") {
    return change.toLimit != null
      ? `Adds ${change.label} (${limit(change.toLimit)})`
      : `Adds ${change.label}`;
  }
  if (change.change === "removed") return `Removes ${change.label}`;
  return `${change.label}: ${limit(change.fromLimit)} → ${limit(change.toLimit)}`;
}

/** "in 3 days" / "today" for expiry, from whole days; no time zone guessing beyond the viewer's clock. */
export function daysLeft(expiresAt: string, now: Date = new Date()): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 86_400_000));
}

/** Date input "2026-12-15" → end of that day in UTC. */
export function expiryFromDay(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const value = new Date(`${day}T23:59:59.000Z`);
  return Number.isNaN(value.getTime()) ? null : value.toISOString();
}
