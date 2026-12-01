import { z } from "zod";
import { canWithdrawCancellation, cancellationOptions } from "@/lib/billing/platform-commerce";

/**
 * Platform subscription console: URL state, row shape and the lifecycle actions
 * the console offers. Action availability mirrors the preconditions of the
 * existing platform RPCs so the console never offers a button the server will
 * refuse; the server still enforces every rule and permission.
 */

export const subscriptionStatuses = [
  "trialing",
  "active",
  "past_due",
  "paused",
  "complimentary",
  "cancelled",
  "expired",
] as const;
export type SubscriptionStatus = (typeof subscriptionStatuses)[number];
export const subscriptionProviders = ["none", "stripe", "razorpay"] as const;
export type SubscriptionProvider = (typeof subscriptionProviders)[number];
export const subscriptionSorts = [
  "renewal",
  "company",
  "plan",
  "status",
  "started",
  "updated",
  "value",
] as const;
export type SubscriptionSort = (typeof subscriptionSorts)[number];

export const subscriptionListInput = z
  .object({
    search: z.string().trim().max(160).default(""),
    status: z.enum(subscriptionStatuses).nullable().default(null),
    plan: z
      .string()
      .regex(/^[a-z0-9_]{1,64}$/)
      .nullable()
      .default(null),
    provider: z.enum(subscriptionProviders).nullable().default(null),
    sort: z.enum(subscriptionSorts).default("renewal"),
    dir: z.enum(["asc", "desc"]).default("asc"),
    page: z.number().int().min(0).max(100000).default(0),
  })
  .strict();
export type SubscriptionListInput = z.infer<typeof subscriptionListInput>;

export type SubscriptionSearch = {
  q?: string | undefined;
  status?: SubscriptionStatus | undefined;
  plan?: string | undefined;
  provider?: SubscriptionProvider | undefined;
  sort?: SubscriptionSort | undefined;
  dir?: "asc" | "desc" | undefined;
  page?: number | undefined;
};

/** URL search for /platform/subscriptions. Invalid values are cleared, never trusted. */
export function parseSubscriptionSearch(raw: Record<string, unknown>): SubscriptionSearch {
  const pick = <T>(schema: z.ZodType<T>, value: unknown): T | undefined => {
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  };
  const q = pick(z.string().trim().min(1).max(160), raw["q"]);
  const page = pick(z.coerce.number().int().min(1).max(100001), raw["page"]);
  return {
    q,
    status: pick(z.enum(subscriptionStatuses), raw["status"]),
    plan: pick(z.string().regex(/^[a-z0-9_]{1,64}$/), raw["plan"]),
    provider: pick(z.enum(subscriptionProviders), raw["provider"]),
    sort: pick(z.enum(subscriptionSorts), raw["sort"]),
    dir: pick(z.enum(["asc", "desc"]), raw["dir"]),
    page,
  };
}

/** Converts URL state (1-based page) to the server request (0-based page). */
export function toListInput(search: SubscriptionSearch): SubscriptionListInput {
  return {
    search: search.q ?? "",
    status: search.status ?? null,
    plan: search.plan ?? null,
    provider: search.provider ?? null,
    sort: search.sort ?? "renewal",
    dir: search.dir ?? "asc",
    page: Math.max(0, (search.page ?? 1) - 1),
  };
}

export type SubscriptionRow = {
  companyId: string;
  companyName: string;
  countryCode: string | null;
  planCode: string;
  planName: string | null;
  status: SubscriptionStatus;
  provider: SubscriptionProvider;
  providerSubscriptionId: string | null;
  billingInterval: "month" | "year" | null;
  currency: string | null;
  unitAmountMinor: number | null;
  startedAt: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  renewsAt: string | null;
  cancelAtPeriodEnd: boolean | null;
  pausedAt: string | null;
  scheduledPlanCode: string | null;
  scheduledAt: string | null;
  complimentaryGrant: boolean;
  lastPaymentAt: string | null;
  lastPaymentStatus: string | null;
  updatedAt: string | null;
};

export type SubscriptionList = {
  rows: SubscriptionRow[];
  total: number;
  pageSize: number;
  statusCounts: Partial<Record<SubscriptionStatus, number>>;
  plans: { code: string; name: string }[];
};

export type SubscriptionHistory = {
  events: {
    id: number;
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    fromPlan: string | null;
    toPlan: string | null;
    source: string;
    reason: string | null;
    effectiveAt: string | null;
    occurredAt: string;
  }[];
  usage: { metric: string; periodStart: string; quantity: number }[];
  features: { key: string; label: string }[];
  activePlans: { code: string; name: string; pricingSource?: string }[];
  billingVisible: boolean;
  payments:
    | {
        id: string;
        provider: string;
        mode: string;
        providerPaymentId: string;
        currency: string;
        amountMinor: number;
        refundedMinor: number;
        status: string;
        method: string | null;
        planCode: string | null;
        periodStart: string | null;
        periodEnd: string | null;
        invoiceIssueError: string | null;
        paidAt: string;
      }[]
    | null;
  invoices:
    | {
        id: string;
        invoiceNumber: string;
        status: string;
        currency: string;
        subtotalMinor: number;
        taxMinor: number;
        totalMinor: number;
        creditedMinor: number;
        planCode: string | null;
        periodStart: string | null;
        periodEnd: string | null;
        issuedAt: string;
      }[]
    | null;
  refunds:
    | {
        id: string;
        amountMinor: number;
        currency: string;
        status: string;
        reason: string;
        createdAt: string;
        completedAt: string | null;
      }[]
    | null;
  providerEvents: { id: string; provider: string; eventType: string; createdAt: string }[] | null;
};

export const subscriptionDetailTabs = [
  "overview",
  "entitlements",
  "addons",
  "offers",
  "billing",
  "history",
] as const;
export type SubscriptionDetailTab = (typeof subscriptionDetailTabs)[number];

/** `?tab=` for a subscription record; Overview is the default and stays out of the URL. */
export function parseSubscriptionDetailSearch(raw: Record<string, unknown>): {
  tab?: Exclude<SubscriptionDetailTab, "overview"> | undefined;
} {
  const parsed = z
    .enum(["entitlements", "addons", "offers", "billing", "history"])
    .safeParse(raw["tab"]);
  return { tab: parsed.success ? parsed.data : undefined };
}

export const statusLabels: Record<SubscriptionStatus, string> = {
  trialing: "Trial",
  active: "Active",
  past_due: "Payment overdue",
  paused: "Suspended",
  complimentary: "Complimentary",
  cancelled: "Cancelled",
  expired: "Expired",
};

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";
export const statusTones: Record<SubscriptionStatus, StatusTone> = {
  trialing: "info",
  active: "success",
  past_due: "danger",
  paused: "warning",
  complimentary: "info",
  cancelled: "neutral",
  expired: "neutral",
};

export function statusLabel(status: string): string {
  return (statusLabels as Record<string, string>)[status] ?? status.replaceAll("_", " ");
}

export const providerLabels: Record<SubscriptionProvider, string> = {
  none: "No card (manual)",
  stripe: "Stripe",
  razorpay: "Razorpay",
};

export type SubscriptionAction =
  | "change-plan"
  | "cancel"
  | "withdraw-cancellation"
  | "extend-trial"
  | "start-trial"
  | "end-trial"
  | "suspend"
  | "reactivate"
  | "grant-complimentary"
  | "revoke-complimentary"
  | "set-limit";

export type ActionSubject = {
  status: string;
  provider: string;
  providerSubscriptionId?: string | null;
  cancelAtPeriodEnd?: boolean | null;
};

/**
 * Lifecycle actions the console offers for a subscription. Each mirrors the
 * precondition of its RPC:
 * - trials: platform_extend_company_trial / platform_end_company_trial (no-card only);
 * - suspend/reactivate: platform_pause_subscription / platform_resume_subscription
 *   (no-card only; card subscriptions are paused at the provider);
 * - complimentary: platform_grant/revoke_subscription_access;
 * - limits: platform_set_entitlement_limit;
 * - plan change: platform_change_trial_plan (no-card trials only);
 * - cancel / withdraw: platform_cancel_subscription / platform_reverse_cancellation
 *   (provider subscriptions only at period end, through the provider; Razorpay is final).
 * All of these RPCs require billing.manage.
 */
export function availableActions(
  subject: ActionSubject | null,
  hasActiveGrant: boolean,
  permissions: readonly string[],
): SubscriptionAction[] {
  if (!subject || !permissions.includes("billing.manage")) return [];
  const manual = subject.provider === "none";
  const actions: SubscriptionAction[] = [];
  const cancellation = {
    status: subject.status,
    provider: subject.provider,
    providerSubscriptionId: subject.providerSubscriptionId ?? null,
    cancelAtPeriodEnd: subject.cancelAtPeriodEnd ?? false,
  };
  if (manual && subject.status === "trialing" && !subject.cancelAtPeriodEnd) {
    actions.push("change-plan");
  }
  if (manual && subject.status === "trialing") actions.push("extend-trial", "end-trial");
  if (manual && (subject.status === "expired" || subject.status === "cancelled")) {
    actions.push("start-trial");
  }
  if (manual && (subject.status === "trialing" || subject.status === "active")) {
    actions.push("suspend");
  }
  if (subject.status === "paused") actions.push("reactivate");
  actions.push(hasActiveGrant ? "revoke-complimentary" : "grant-complimentary");
  actions.push("set-limit");
  if (cancellationOptions(cancellation).length > 0) actions.push("cancel");
  if (canWithdrawCancellation(cancellation)) actions.push("withdraw-cancellation");
  return actions;
}

/** A paid provider mandate keeps charging even when complimentary access is granted. */
export function paidProviderOverlap(subject: ActionSubject | null): boolean {
  return (
    !!subject &&
    (subject.provider === "stripe" || subject.provider === "razorpay") &&
    ["active", "trialing", "past_due", "paused"].includes(subject.status)
  );
}

/** Days until a timestamp, rounded down; negative when it has passed. */
export function daysUntil(iso: string | null, now: Date = new Date()): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  return Math.floor((at - now.getTime()) / 86_400_000);
}
