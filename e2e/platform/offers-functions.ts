// In-memory commercial offers shared by the staff panel and the customer card fixtures. The SQL
// rules (permissions, one open offer, promo code limits, expiry, acceptance changing nothing and
// completion only from provider-confirmed subscription state) are tested in
// tests/integration/commercial-offers.sql; these stubs mirror the refusals for the browser.
import type {
  CommercialOffer,
  CustomerOffers,
  StaffOffers,
} from "../../src/lib/billing/commercial-offers";
import { fixtureIds } from "./subscription-functions";

const params = new URLSearchParams(location.search);
const canManage = !params.has("readonly") && !params.has("viewonly");
const now = () => new Date().toISOString();
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const plans = [
  { code: "starter", name: "Starter" },
  { code: "growth", name: "Growth" },
  { code: "professional", name: "Professional" },
];
const base = (o: Partial<CommercialOffer>): CommercialOffer => ({
  id: "50000000-0000-4000-8000-000000000001",
  companyId: fixtureIds.acme,
  planCode: "professional",
  planName: "Professional",
  interval: "month",
  offerCode: null,
  title: "Offer",
  message: null,
  fromPlanCode: "growth",
  fromInterval: "month",
  status: "pending",
  expiresAt: inDays(10),
  createdAt: now(),
  createdByName: "Priya Owner",
  decidedAt: null,
  decisionNote: null,
  decidedByName: null,
  withdrawnAt: null,
  withdrawnReason: null,
  completedAt: null,
  ...o,
});
const offers: CommercialOffer[] = params.has("nooffers")
  ? []
  : [
      base({
        title: "Move to Professional with 15% off",
        message: "As discussed on our call.",
        offerCode: "ACME15",
        fromPlanCode: "starter",
      }),
      base({
        id: "50000000-0000-4000-8000-000000000002",
        status: "rejected",
        planCode: "growth",
        planName: "Growth",
        title: "Earlier offer",
        decidedAt: inDays(-30),
        decisionNote: "Not this quarter",
        createdAt: inDays(-35),
      }),
    ];
let seq = 3;
const effective = (o: CommercialOffer): CommercialOffer =>
  o.status === "pending" && o.expiresAt <= now() ? { ...o, status: "expired" } : o;
const requireManage = () => {
  if (!canManage) throw new Error("You do not have permission to manage billing.");
};

export async function getCompanyOffers({
  data,
}: {
  data: { companyId: string };
}): Promise<CustomerOffers> {
  if (params.has("offersfail")) throw new Error("Billing service unavailable");
  return JSON.parse(
    JSON.stringify({
      current: {
        planCode: "starter",
        planName: "Starter",
        interval: "month",
        status: "trialing",
        provider: "none",
        currency: "USD",
        amountMinor: null,
      },
      offers: offers
        .filter((o) => o.companyId === data.companyId)
        .map(effective)
        .map((o) =>
          o.status === "pending" || o.status === "accepted"
            ? {
                ...o,
                available: true,
                proposed: {
                  planName: o.planName,
                  interval: o.interval,
                  currency: "USD",
                  amountMinor: 4900,
                  totalMinor: o.offerCode ? 4165 : 4900,
                  tax: null,
                  coupon: o.offerCode
                    ? {
                        code: o.offerCode,
                        discountMinor: 735,
                        durationType: "once",
                        durationMonths: null,
                      }
                    : null,
                },
                featureChanges: [
                  {
                    featureKey: "projects",
                    label: "Projects",
                    change: "added",
                    fromLimit: null,
                    toLimit: null,
                  },
                  {
                    featureKey: "users",
                    label: "Users",
                    change: "limit",
                    fromLimit: 3,
                    toLimit: 10,
                  },
                  {
                    featureKey: "sms",
                    label: "SMS reminders",
                    change: "removed",
                    fromLimit: null,
                    toLimit: null,
                  },
                ],
              }
            : o,
        ),
    }),
  ) as CustomerOffers;
}

export async function decideCommercialOffer({
  data,
}: {
  data: { id: string; decision: "accept" | "reject"; note: string };
}) {
  const o = offers.find((x) => x.id === data.id);
  if (!o || effective(o).status !== "pending") throw new Error("This offer is no longer open");
  o.status = data.decision === "accept" ? "accepted" : "rejected";
  o.decidedAt = now();
  o.decisionNote = data.note || null;
  o.decidedByName = "Alex Customer";
  return o;
}

export async function getStaffCompanyOffers({
  data,
}: {
  data: { companyId: string };
}): Promise<StaffOffers> {
  return JSON.parse(
    JSON.stringify({
      canManage,
      plans,
      promoCodes: [{ code: "ACME15", name: "Acme 15%" }],
      offers: offers.filter((o) => o.companyId === data.companyId).map(effective),
    }),
  ) as StaffOffers;
}

export async function createCommercialOffer({
  data,
}: {
  data: {
    companyId: string;
    planCode: string;
    interval: "month" | "year";
    offerCode: string | null;
    title: string;
    message: string;
    expiresAt: string;
  };
}) {
  requireManage();
  if (
    offers.some(
      (o) =>
        o.companyId === data.companyId && ["pending", "accepted"].includes(effective(o).status),
    )
  ) {
    throw new Error("The business already has an open offer. Withdraw it first.");
  }
  const offer = base({
    id: `50000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
    companyId: data.companyId,
    planCode: data.planCode,
    planName: plans.find((p) => p.code === data.planCode)?.name ?? data.planCode,
    interval: data.interval,
    offerCode: data.offerCode,
    title: data.title,
    message: data.message || null,
    expiresAt: data.expiresAt,
  });
  offers.unshift(offer);
  return offer;
}

export async function withdrawCommercialOffer({ data }: { data: { id: string; reason: string } }) {
  requireManage();
  const o = offers.find((x) => x.id === data.id);
  if (!o || !["pending", "accepted"].includes(o.status))
    throw new Error("Only an open offer can be withdrawn");
  o.status = "withdrawn";
  o.withdrawnAt = now();
  o.withdrawnReason = data.reason;
  return o;
}
