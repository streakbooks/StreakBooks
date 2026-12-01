// In-memory plan catalogue for the plans and features fixtures. SQL rules (permissions, four-eyes
// publishing, dependency validation, price book) are tested in tests/integration/platform-plan-catalogue.sql;
// these stubs mirror them so the workspace can be exercised in a browser.
const params = new URLSearchParams(location.search);
const me = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-0000000000ff";
const now = () => new Date().toISOString();
type Cell = { enabled: boolean; limit: number | null };
type Price = {
  country: string | null;
  currency: string;
  interval: "month" | "year";
  amountMinor: number;
  strategy: string;
  needsReview: boolean;
};
type Version = {
  id: string;
  versionNo: number;
  status: "draft" | "review" | "published" | "archived";
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  publishedAt: string | null;
  reason: string | null;
  limits: Record<string, Cell>;
  prices: Price[];
  subscribers: number;
};
type Plan = {
  code: string;
  name: string;
  audience: string;
  summary: string;
  isPublic: boolean;
  isActive: boolean;
  sortOrder: number;
  rank: number;
  trialEnabled: boolean;
  trialDays: number;
  pricingSource: "legacy" | "price_book";
  updatedAt: string;
  subscribers: Record<string, number>;
  versions: Version[];
  priceInputs: {
    interval: "month" | "year";
    country: string | null;
    currency: string;
    amountMinor: number;
    updatedAt: string;
  }[];
};
export const planFeatures = [
  { key: "bank_import", label: "Bank import", module: "banking", metering: "none" },
  { key: "bank_feeds", label: "Bank feeds", module: "banking", metering: "count" },
  { key: "inventory", label: "Inventory", module: "inventory", metering: "none" },
  { key: "pos", label: "Point of sale", module: "pos", metering: "none" },
];
const dependencies = [
  { featureKey: "bank_feeds", otherKey: "bank_import", kind: "requires" as const },
];
const base = (month: number, year: number): Price[] => [
  {
    country: null,
    currency: "USD",
    interval: "month",
    amountMinor: month,
    strategy: "BASE",
    needsReview: false,
  },
  {
    country: null,
    currency: "USD",
    interval: "year",
    amountMinor: year,
    strategy: "BASE",
    needsReview: false,
  },
];
const version = (
  id: string,
  no: number,
  status: Version["status"],
  limits: Record<string, Cell>,
  prices: Price[],
  createdBy = other,
  subscribers = 0,
): Version => ({
  id,
  versionNo: no,
  status,
  createdBy,
  createdByName: createdBy === me ? "Platform Owner" : "Other Owner",
  createdAt: "2026-11-01T00:00:00Z",
  publishedAt: status === "published" || status === "archived" ? "2026-11-02T00:00:00Z" : null,
  reason: "Seed",
  limits,
  prices,
  subscribers,
});
const on: Cell = { enabled: true, limit: null };
const plans: Plan[] = [
  {
    code: "standard",
    name: "Standard",
    audience: "Small businesses",
    summary: "Core accounting.",
    isPublic: true,
    isActive: true,
    sortOrder: 10,
    rank: 10,
    trialEnabled: true,
    trialDays: 14,
    pricingSource: "price_book",
    updatedAt: "2026-11-01T00:00:00Z",
    subscribers: { active: 2 },
    versions: [
      version(
        "10000000-0000-4000-8000-000000000001",
        1,
        "published",
        { bank_import: on },
        base(1500, 15000),
        other,
        2,
      ),
    ],
    priceInputs: [
      {
        interval: "month",
        country: null,
        currency: "USD",
        amountMinor: 1500,
        updatedAt: "2026-11-01T00:00:00Z",
      },
      {
        interval: "year",
        country: null,
        currency: "USD",
        amountMinor: 15000,
        updatedAt: "2026-11-01T00:00:00Z",
      },
    ],
  },
  {
    code: "pro",
    name: "Pro",
    audience: "Growing teams",
    summary: "Everything in Standard plus feeds.",
    isPublic: true,
    isActive: true,
    sortOrder: 20,
    rank: 20,
    trialEnabled: true,
    trialDays: 14,
    pricingSource: "price_book",
    updatedAt: "2026-11-01T00:00:00Z",
    subscribers: { active: 1, trialing: 1 },
    versions: [
      version(
        "20000000-0000-4000-8000-000000000003",
        3,
        "draft",
        { bank_import: on, bank_feeds: { enabled: true, limit: 10 }, inventory: on },
        base(3500, 35000),
      ),
      version(
        "20000000-0000-4000-8000-000000000002",
        2,
        "published",
        { bank_import: on, bank_feeds: { enabled: true, limit: 5 }, inventory: on },
        [
          ...base(3000, 30000),
          {
            country: "IN",
            currency: "INR",
            interval: "month",
            amountMinor: 99900,
            strategy: "FIXED",
            needsReview: false,
          },
        ],
        other,
        2,
      ),
      version(
        "20000000-0000-4000-8000-000000000001",
        1,
        "archived",
        { bank_import: on },
        base(2500, 25000),
      ),
    ],
    priceInputs: [
      {
        interval: "month",
        country: null,
        currency: "USD",
        amountMinor: 3000,
        updatedAt: "2026-11-01T00:00:00Z",
      },
    ],
  },
];
const history: {
  id: number;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  actor: string | null;
  before: null;
  after: null;
  at: string;
  planCode: string;
}[] = [];
let seq = 1;
const log = (planCode: string, action: string, reason: string) =>
  history.unshift({
    id: seq++,
    action,
    entityType: "billing_plan",
    entityId: planCode,
    reason,
    actor: "Platform Owner",
    before: null,
    after: null,
    at: now(),
    planCode,
  });
const find = (code: string) => {
  const plan = plans.find((p) => p.code === code);
  if (!plan) throw new Error("Unknown plan");
  return plan;
};
const enabledSet = (limits: Record<string, Cell>) =>
  new Set(
    Object.entries(limits)
      .filter(([, c]) => c.enabled)
      .map(([k]) => k),
  );
const issues = (limits: Record<string, Cell>, touched?: Set<string>) => {
  const set = enabledSet(limits);
  return dependencies
    .filter((d) => set.has(d.featureKey) && !set.has(d.otherKey))
    .filter((d) => !touched || touched.has(d.featureKey) || touched.has(d.otherKey))
    .map((d) => `${d.featureKey} requires ${d.otherKey}`);
};
const nextNo = (plan: Plan) => Math.max(...plan.versions.map((v) => v.versionNo)) + 1;
const newId = () => `30000000-0000-4000-8000-${String(seq++).padStart(12, "0")}`;

export async function getPlanCatalogue() {
  return {
    canManage: !params.has("readonly"),
    isOwner: !params.has("finance"),
    me,
    plans: plans.map((p) => ({
      ...p,
      versions: p.versions.map(({ limits: _limits, ...v }) => ({
        ...v,
        visibility: "live",
        name: p.name,
        summary: p.summary,
        priceBook: true,
      })),
    })),
    countries: [{ code: "IN", name: "India", currency: "INR" }],
    history,
  };
}
export async function getPlanFeatureMatrix() {
  return {
    canEdit: !params.has("readonly"),
    plans: plans.map((p) => ({
      code: p.code,
      name: p.name,
      rank: p.rank,
      isPublic: p.isPublic,
      isActive: p.isActive,
      versions: p.versions.map((v) => ({
        id: v.id,
        versionNo: v.versionNo,
        status: v.status,
        visibility: "live",
        reason: v.reason,
        createdBy: v.createdBy,
        createdAt: v.createdAt,
        publishedAt: v.publishedAt,
        priceBook: true,
        editable: (v.status === "draft" || v.status === "review") && v.createdBy === me,
        limits: v.limits,
      })),
    })),
    features: planFeatures.map((f) => ({
      ...f,
      description: `${f.label} for StreakBooks.`,
      category: "module",
      availability: f.key === "pos" ? "coming_soon" : "available",
      defaultEnabled: false,
    })),
    dependencies,
    history: [],
  };
}
export async function createPlan({
  data,
}: {
  data: {
    code: string;
    name: string;
    summary: string;
    audience: string;
    rank: number;
    sortOrder: number;
    trialEnabled: boolean;
    trialDays: number;
    monthlyUsdMinor: number;
    yearlyUsdMinor: number | null;
    templatePlan: string | null;
    reason: string;
  };
}) {
  if (plans.some((p) => p.code === data.code))
    throw new Error("A plan with that code already exists");
  const template = data.templatePlan
    ? find(data.templatePlan).versions.find((v) => v.status === "published")
    : null;
  const prices: Price[] = [
    {
      country: null,
      currency: "USD",
      interval: "month",
      amountMinor: data.monthlyUsdMinor,
      strategy: "BASE",
      needsReview: false,
    },
  ];
  if (data.yearlyUsdMinor)
    prices.push({
      country: null,
      currency: "USD",
      interval: "year",
      amountMinor: data.yearlyUsdMinor,
      strategy: "BASE",
      needsReview: false,
    });
  plans.push({
    code: data.code,
    name: data.name,
    audience: data.audience,
    summary: data.summary,
    isPublic: false,
    isActive: true,
    sortOrder: data.sortOrder,
    rank: data.rank,
    trialEnabled: data.trialEnabled,
    trialDays: data.trialDays,
    pricingSource: "price_book",
    updatedAt: now(),
    subscribers: {},
    versions: [version(newId(), 1, "draft", { ...(template?.limits ?? {}) }, prices, me)],
    priceInputs: prices.map((p) => ({
      interval: p.interval,
      country: null,
      currency: "USD",
      amountMinor: p.amountMinor,
      updatedAt: now(),
    })),
  });
  log(data.code, "plan.created", data.reason);
  return { code: data.code, created: true as const, versionId: "v1", status: "draft" };
}
export async function updatePlan({
  data,
}: {
  data: {
    code: string;
    name: string;
    summary: string;
    audience: string;
    rank: number;
    sortOrder: number;
    trialEnabled: boolean;
    trialDays: number;
    isPublic: boolean;
    isActive: boolean;
    reason: string;
  };
}) {
  const plan = find(data.code);
  if (data.isPublic && !plan.versions.some((v) => v.status === "published"))
    throw new Error("Publish a version before showing the plan publicly");
  Object.assign(plan, {
    name: data.name,
    summary: data.summary,
    audience: data.audience,
    rank: data.rank,
    sortOrder: data.sortOrder,
    trialEnabled: data.trialEnabled,
    trialDays: data.trialDays,
    isPublic: data.isPublic,
    isActive: data.isActive,
    updatedAt: now(),
  });
  log(data.code, "plan.updated", data.reason);
  return { code: data.code, created: false as const };
}
type Change = { featureKey: string; enabled: boolean; limit: number | null };
const apply = (limits: Record<string, Cell>, changes: Change[]) => {
  const next = { ...limits };
  for (const c of changes) next[c.featureKey] = { enabled: c.enabled, limit: c.limit };
  return next;
};
export async function draftPlanFeatures({
  data,
}: {
  data: { planCode: string; changes: Change[]; reason: string };
}) {
  const plan = find(data.planCode);
  const live = plan.versions.find((v) => v.status === "published");
  if (!live) throw new Error("The plan has no published version to start from");
  const limits = apply(live.limits, data.changes);
  const problems = issues(limits, new Set(data.changes.map((c) => c.featureKey)));
  if (problems.length) throw new Error(`These changes break a dependency: ${problems.join("; ")}`);
  plan.versions.unshift(
    version(
      newId(),
      nextNo(plan),
      "draft",
      limits,
      live.prices.map((p) => ({ ...p })),
      me,
    ),
  );
  log(plan.code, "plan.limits_drafted", data.reason);
  return { versionId: plan.versions[0]!.id, status: "draft", fromVersionId: live.id };
}
export async function updatePlanVersionFeatures({
  data,
}: {
  data: { versionId: string; changes: Change[]; reason: string };
}) {
  const plan = plans.find((p) => p.versions.some((v) => v.id === data.versionId));
  const v = plan?.versions.find((x) => x.id === data.versionId);
  if (!plan || !v || v.createdBy !== me) throw new Error("Only the version's author can edit it");
  const limits = apply(v.limits, data.changes);
  const problems = issues(limits, new Set(data.changes.map((c) => c.featureKey)));
  if (problems.length) throw new Error(`These changes break a dependency: ${problems.join("; ")}`);
  v.limits = limits;
  log(plan.code, "plan.limits_updated", data.reason);
  return { versionId: v.id, status: v.status };
}
export async function publishPlanVersion({
  data,
}: {
  data: { versionId: string; reason: string };
}) {
  if (params.has("finance")) throw new Error("Only Superadmin may publish or roll back prices");
  const plan = plans.find((p) => p.versions.some((v) => v.id === data.versionId))!;
  const target = plan.versions.find((v) => v.id === data.versionId)!;
  if (target.createdBy === me)
    throw new Error("Another platform owner must publish prices you drafted");
  const problems = issues(target.limits);
  if (problems.length) throw new Error(`This version cannot go live: ${problems.join("; ")}`);
  for (const v of plan.versions) if (v.status === "published") v.status = "archived";
  target.status = "published";
  target.publishedAt = now();
  log(plan.code, "price.publish", data.reason);
  return {
    versionId: target.id,
    status: "published",
    marginWarning: null,
    grandfathered: true,
    ok: true,
  };
}
export async function rollbackPlanVersion({
  data,
}: {
  data: { planCode: string; reason: string };
}) {
  const plan = find(data.planCode);
  const target = plan.versions
    .filter((v) => v.status === "archived")
    .sort((a, b) => b.versionNo - a.versionNo)[0];
  if (!target) throw new Error("No eligible price version");
  for (const v of plan.versions) if (v.status === "published") v.status = "archived";
  target.status = "published";
  log(plan.code, "price.rollback", data.reason);
  return {
    versionId: target.id,
    status: "published",
    marginWarning: null,
    grandfathered: true,
    ok: true,
  };
}
export async function savePriceInput({
  data,
}: {
  data: {
    planCode: string;
    interval: "month" | "year";
    country: string | null;
    currency: string;
    amountMinor: number | null;
    reason: string;
  };
}) {
  const plan = find(data.planCode);
  plan.priceInputs = plan.priceInputs.filter(
    (i) => !(i.interval === data.interval && i.country === data.country),
  );
  if (data.amountMinor != null)
    plan.priceInputs.push({
      interval: data.interval,
      country: data.country,
      currency: data.currency,
      amountMinor: data.amountMinor,
      updatedAt: now(),
    });
  log(plan.code, "pricing.input_set", data.reason);
  return { planCode: data.planCode };
}
export async function draftCountryPrices({ data }: { data: { planCode: string; reason: string } }) {
  const plan = find(data.planCode);
  const live = plan.versions.find((v) => v.status === "published");
  if (!live) throw new Error("The plan has no published version to start from");
  const prices: Price[] = plan.priceInputs
    .filter((i) => i.country === null)
    .map((i) => ({
      country: null,
      currency: "USD",
      interval: i.interval,
      amountMinor: i.amountMinor,
      strategy: "BASE",
      needsReview: false,
    }));
  plan.versions.unshift(version(newId(), nextNo(plan), "draft", { ...live.limits }, prices, me));
  log(plan.code, "pricing.country_prices_drafted", data.reason);
  return { versionId: plan.versions[0]!.id, status: "draft" };
}
export async function savePlanVersionDraft() {
  throw new Error("Not used in this fixture");
}
