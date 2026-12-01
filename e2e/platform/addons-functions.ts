// In-memory add-on catalogue for the add-on fixtures. The SQL rules (permissions, validation,
// plan/industry/dependency checks and the evaluator's grants and limits) are tested in
// tests/integration/platform-addons.sql; these stubs mirror the refusals so the UI can be
// exercised in a browser.
import type {
  Addon,
  AddonCatalogue,
  AddonHistoryEntry,
  AddonInput,
  CompanyAddon,
  CompanyAddons,
} from "../../src/lib/platform/addons";
import { fixtureIds } from "./subscription-functions";

const params = new URLSearchParams(location.search);
const canManage = !params.has("readonly") && !params.has("viewonly");
const now = () => new Date().toISOString();
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

const features = [
  { key: "projects", label: "Projects", metering: "none", category: "module" },
  { key: "invoices_per_month", label: "Invoices per month", metering: "count", category: "limit" },
  { key: "priority_support", label: "Priority support", metering: "none", category: "service" },
  { key: "pos", label: "Point of sale", metering: "none", category: "module" },
];
const plans = [
  { code: "starter", name: "Starter", isActive: true },
  { code: "growth", name: "Growth", isActive: true },
];
const industries = [
  { code: "general_business", name: "General business", status: "active" },
  { code: "retail", name: "Retail", status: "active" },
];
const business: Record<string, { planCode: string; industryCode: string }> = {
  [fixtureIds.acme]: { planCode: "growth", industryCode: "general_business" },
  [fixtureIds.bloom]: { planCode: "starter", industryCode: "general_business" },
  [fixtureIds.cedar]: { planCode: "starter", industryCode: "retail" },
};
const names: Record<string, string> = {
  [fixtureIds.acme]: "Acme Traders",
  [fixtureIds.bloom]: "Bloom Studio",
  [fixtureIds.cedar]: "Cedar Clinic",
};

type Assignment = {
  id: string;
  companyId: string;
  addonCode: string;
  quantity: number;
  startsAt: string;
  endsAt: string | null;
  cancelledAt: string | null;
  reason: string;
  createdAt: string;
};
const addons: Omit<Addon, "activeAssignments" | "assignments">[] = [
  {
    code: "extra_invoices",
    name: "Extra invoices",
    description: "Raises the monthly invoice limit.",
    status: "active",
    currency: "USD",
    monthlyAmountMinor: 500,
    yearlyAmountMinor: 5000,
    unitLabel: "pack",
    maxQuantity: 5,
    selfServe: false,
    needsReview: false,
    compatiblePlans: ["growth"],
    eligibleIndustries: [],
    version: 1,
    updatedAt: ago(10),
    features: [{ featureKey: "invoices_per_month", limitIncrement: 100 }],
  },
  {
    code: "priority_support",
    name: "Priority support",
    description: null,
    status: "active",
    currency: "USD",
    monthlyAmountMinor: 1900,
    yearlyAmountMinor: null,
    unitLabel: "business",
    maxQuantity: 1,
    selfServe: false,
    needsReview: false,
    compatiblePlans: [],
    eligibleIndustries: [],
    version: 2,
    updatedAt: ago(5),
    features: [{ featureKey: "priority_support", limitIncrement: null }],
  },
  {
    code: "retail_pos",
    name: "Retail point of sale",
    description: "Point of sale for retail businesses.",
    status: "active",
    currency: "USD",
    monthlyAmountMinor: 1500,
    yearlyAmountMinor: null,
    unitLabel: "location",
    maxQuantity: 10,
    selfServe: false,
    needsReview: false,
    compatiblePlans: [],
    eligibleIndustries: ["retail"],
    version: 1,
    updatedAt: ago(3),
    features: [{ featureKey: "pos", limitIncrement: null }],
  },
  {
    code: "sms_credits",
    name: "SMS credits",
    description: null,
    status: "draft",
    currency: "USD",
    monthlyAmountMinor: 300,
    yearlyAmountMinor: null,
    unitLabel: "bundle",
    maxQuantity: 1,
    selfServe: false,
    needsReview: false,
    compatiblePlans: [],
    eligibleIndustries: [],
    version: 1,
    updatedAt: ago(30),
    features: [],
  },
];
const assignments: Assignment[] = [
  {
    id: "30000000-0000-4000-8000-000000000001",
    companyId: fixtureIds.acme,
    addonCode: "priority_support",
    quantity: 1,
    startsAt: ago(20),
    endsAt: null,
    cancelledAt: null,
    reason: "Annual deal",
    createdAt: ago(20),
  },
];
const history: AddonHistoryEntry[] = [
  {
    id: 1,
    action: "addon.assigned",
    entityId: "30000000-0000-4000-8000-000000000001",
    reason: "Annual deal",
    actor: "Priya Owner",
    before: null,
    after: null,
    at: ago(20),
  },
];
let seq = 2;

const statusOf = (a: Assignment): CompanyAddon["status"] =>
  a.cancelledAt
    ? "cancelled"
    : a.endsAt && a.endsAt <= now()
      ? "expired"
      : a.startsAt > now()
        ? "scheduled"
        : "active";
const live = (a: Assignment) => statusOf(a) === "active" || statusOf(a) === "scheduled";
const log = (action: string, entityId: string, reason: string) =>
  history.unshift({
    id: ++seq,
    action,
    entityId,
    reason,
    actor: "Priya Owner",
    before: null,
    after: null,
    at: now(),
  });
const requireManage = () => {
  if (!canManage) throw new Error("You do not have permission to manage billing.");
};
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export async function getAddonCatalogue(): Promise<AddonCatalogue> {
  return json({
    canManage,
    features,
    plans,
    industries,
    currencies: ["EUR", "GBP", "INR", "USD"],
    addons: addons.map((a) => ({
      ...a,
      activeAssignments: assignments.filter((x) => x.addonCode === a.code && live(x)).length,
      assignments: assignments
        .filter((x) => x.addonCode === a.code)
        .map((x) => ({
          id: x.id,
          companyId: x.companyId,
          companyName: names[x.companyId] ?? x.companyId,
          quantity: x.quantity,
          status: statusOf(x),
          startsAt: x.startsAt,
          endsAt: x.endsAt,
        })),
    })),
    history,
  });
}

export async function saveAddon({ data }: { data: AddonInput }) {
  requireManage();
  const { reason, expectedVersion, ...payload } = data;
  const existing = addons.find((a) => a.code === payload.code);
  if (existing) {
    if (existing.version !== expectedVersion) {
      throw new Error("This add-on changed since you opened it. Reload and try again.");
    }
    Object.assign(existing, payload, { version: existing.version + 1, updatedAt: now() });
    log("addon.updated", existing.code, reason);
    return { code: existing.code, version: existing.version };
  }
  if (expectedVersion != null) throw new Error("Add-on not found");
  addons.push({
    ...payload,
    description: payload.description || null,
    selfServe: false,
    needsReview: false,
    version: 1,
    updatedAt: now(),
  });
  log("addon.created", payload.code, reason);
  return { code: payload.code, version: 1 };
}

export async function getCompanyAddons({
  data,
}: {
  data: { companyId: string };
}): Promise<CompanyAddons> {
  return json({
    business: business[data.companyId] ?? null,
    canManage,
    available: addons
      .filter((a) => a.status === "active")
      .map((a) => ({
        code: a.code,
        name: a.name,
        maxQuantity: a.maxQuantity,
        unitLabel: a.unitLabel,
        currency: a.currency,
        monthlyAmountMinor: a.monthlyAmountMinor,
        compatiblePlans: a.compatiblePlans,
        eligibleIndustries: a.eligibleIndustries,
      })),
    assignments: assignments
      .filter((x) => x.companyId === data.companyId)
      .map((x) => {
        const a = addons.find((y) => y.code === x.addonCode)!;
        return {
          id: x.id,
          addonCode: x.addonCode,
          name: a.name,
          quantity: x.quantity,
          unitLabel: a.unitLabel,
          status: statusOf(x),
          startsAt: x.startsAt,
          endsAt: x.endsAt,
          source: "platform" as const,
          reason: x.reason,
          cancelledAt: x.cancelledAt,
          createdAt: x.createdAt,
          currency: a.currency,
          monthlyAmountMinor: a.monthlyAmountMinor,
          features: a.features,
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  });
}

export async function assignAddon({
  data,
}: {
  data: {
    companyId: string;
    addonCode: string;
    quantity: number;
    endsAt: string | null;
    reason: string;
  };
}) {
  requireManage();
  const addon = addons.find((a) => a.code === data.addonCode);
  if (!addon || addon.status !== "active") throw new Error("Only an active add-on can be assigned");
  if (data.quantity > addon.maxQuantity) {
    throw new Error(`Quantity must be between 1 and ${addon.maxQuantity}`);
  }
  const b = business[data.companyId];
  if (addon.compatiblePlans.length && !addon.compatiblePlans.includes(b?.planCode ?? "")) {
    throw new Error("This add-on is not available on the business's plan");
  }
  if (
    assignments.some((x) => x.companyId === data.companyId && x.addonCode === addon.code && live(x))
  ) {
    throw new Error(
      "The business already has this add-on. Change its quantity or end date instead.",
    );
  }
  const id = `30000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  assignments.push({
    id,
    companyId: data.companyId,
    addonCode: addon.code,
    quantity: data.quantity,
    startsAt: now(),
    endsAt: data.endsAt,
    cancelledAt: null,
    reason: data.reason,
    createdAt: now(),
  });
  log("addon.assigned", id, data.reason);
  return { id, quantity: data.quantity };
}

export async function updateAddonAssignment({
  data,
}: {
  data: { id: string; quantity: number; endsAt: string | null; reason: string };
}) {
  requireManage();
  const row = assignments.find((x) => x.id === data.id && live(x));
  if (!row) throw new Error("No active add-on assignment");
  const addon = addons.find((a) => a.code === row.addonCode)!;
  if (data.quantity > addon.maxQuantity) {
    throw new Error(`Quantity must be between 1 and ${addon.maxQuantity}`);
  }
  row.quantity = data.quantity;
  row.endsAt = data.endsAt;
  log("addon.assignment_updated", row.id, data.reason);
  return { id: row.id, quantity: row.quantity };
}

export async function cancelAddonAssignment({ data }: { data: { id: string; reason: string } }) {
  requireManage();
  const row = assignments.find((x) => x.id === data.id && live(x));
  if (!row) throw new Error("No active add-on assignment");
  row.cancelledAt = now();
  log("addon.cancelled", row.id, data.reason);
  return { id: row.id, status: "cancelled" as const };
}
