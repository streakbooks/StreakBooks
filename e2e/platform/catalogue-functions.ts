// In-memory adapter for the product configuration fixture. The SQL rules (permissions, versions,
// dependency validation) are tested in tests/integration/platform-product-catalogue.sql; these stubs
// mirror them so the screens can be exercised in a browser.
const params = new URLSearchParams(location.search);
const now = () => new Date().toISOString();
const features = [
  {
    key: "bank_import",
    label: "Bank import",
    module: "banking",
    availability: "available",
    current: null,
    killSwitch: false,
  },
  {
    key: "bank_feeds",
    label: "Bank feeds",
    module: "banking",
    availability: "available",
    current: null,
    killSwitch: false,
  },
  {
    key: "inventory",
    label: "Inventory",
    module: "inventory",
    availability: "available",
    current: null,
    killSwitch: false,
  },
  {
    key: "pos",
    label: "Point of sale",
    module: "pos",
    availability: "coming_soon",
    current: {
      id: "r1",
      feature_key: "pos",
      mode: "percentage",
      percent: 25,
      allowlist: [],
      target_region: null,
      starts_at: null,
      ends_at: null,
      reason: "Pilot",
      created_by: null,
      created_at: "2026-11-20T10:00:00Z",
    },
    killSwitch: false,
  },
];
const dependencies = [
  { featureKey: "bank_feeds", otherKey: "bank_import", kind: "requires" as const },
];
type Rule = { featureKey: string; eligible: boolean; updatedAt: string };
const industries = [
  {
    code: "general_business",
    name: "General business",
    description: "Every module is available.",
    status: "active",
    sortOrder: 0,
    defaultSettings: {},
    version: 1,
    createdAt: "2026-11-30T00:00:00Z",
    updatedAt: "2026-11-30T00:00:00Z",
    updatedBy: null,
    customers: 3,
    activeSubscriptions: 2,
    rules: [] as Rule[],
    dependencyIssues: [],
  },
  {
    code: "education",
    name: "Education",
    description: null,
    status: "draft",
    sortOrder: 10,
    defaultSettings: {},
    version: 1,
    createdAt: "2026-11-30T00:00:00Z",
    updatedAt: "2026-11-30T00:00:00Z",
    updatedBy: null,
    customers: 0,
    activeSubscriptions: 0,
    rules: [] as Rule[],
    dependencyIssues: [],
  },
  {
    code: "retail",
    name: "Retail",
    description: "Shops and stores.",
    status: "active",
    sortOrder: 40,
    defaultSettings: {},
    version: 2,
    createdAt: "2026-11-30T00:00:00Z",
    updatedAt: "2026-11-30T00:00:00Z",
    updatedBy: "Platform Owner",
    customers: 1,
    activeSubscriptions: 1,
    rules: [
      { featureKey: "inventory", eligible: false, updatedAt: "2026-11-30T00:00:00Z" },
    ] as Rule[],
    dependencyIssues: [],
  },
];
const history: {
  id: number;
  action: string;
  entityId: string;
  reason: string;
  actor: string | null;
  before: unknown;
  after: unknown;
  at: string;
}[] = [];
let seq = 1;
const rulesObject = (rules: Rule[]) =>
  Object.fromEntries(rules.map((r) => [r.featureKey, r.eligible]));

export async function getProductCatalogue() {
  if (params.has("catalogueerror"))
    throw new Error("Platform permission features.view and an active MFA session are required");
  return { canManage: !params.has("readonly"), industries, dependencies, history };
}
export async function saveIndustry({
  data,
}: {
  data: {
    code: string;
    name: string;
    description: string;
    status: string;
    sortOrder: number;
    expectedVersion: number | null;
    reason: string;
  };
}) {
  const found = industries.find((i) => i.code === data.code);
  if (!found && data.expectedVersion !== null) throw new Error("Industry not found");
  if (found && found.version !== data.expectedVersion)
    throw new Error("This industry changed since you opened it. Reload and try again.");
  if (found && data.status === "retired" && found.customers > 0)
    throw new Error("Move every company out of this industry before retiring it");
  const before = found ? { ...found } : null;
  if (found) {
    Object.assign(found, {
      name: data.name,
      description: data.description || null,
      status: data.status,
      sortOrder: data.sortOrder,
      version: found.version + 1,
      updatedAt: now(),
      updatedBy: "Platform Owner",
    });
  } else {
    industries.push({
      code: data.code,
      name: data.name,
      description: data.description || null,
      status: data.status,
      sortOrder: data.sortOrder,
      defaultSettings: {},
      version: 1,
      createdAt: now(),
      updatedAt: now(),
      updatedBy: "Platform Owner",
      customers: 0,
      activeSubscriptions: 0,
      rules: [],
      dependencyIssues: [],
    });
  }
  history.unshift({
    id: seq++,
    action: found ? "industry.updated" : "industry.created",
    entityId: data.code,
    reason: data.reason,
    actor: "Platform Owner",
    before: before ? { name: before.name, status: before.status } : null,
    after: { name: data.name, status: data.status },
    at: now(),
  });
  return { code: data.code, version: found?.version ?? 1 };
}
export async function setIndustryFeatureRules({
  data,
}: {
  data: {
    code: string;
    expectedVersion: number;
    changes: { featureKey: string; eligible: boolean | null }[];
    reason: string;
  };
}) {
  const found = industries.find((i) => i.code === data.code);
  if (!found) throw new Error("Industry not found");
  if (found.version !== data.expectedVersion)
    throw new Error("This industry changed since you opened it. Reload and try again.");
  const before = rulesObject(found.rules);
  let rules = found.rules.filter((r) => !data.changes.some((c) => c.featureKey === r.featureKey));
  for (const c of data.changes)
    if (c.eligible !== null)
      rules.push({ featureKey: c.featureKey, eligible: c.eligible, updatedAt: now() });
  const off = new Set(rules.filter((r) => !r.eligible).map((r) => r.featureKey));
  for (const d of dependencies) {
    if (!off.has(d.featureKey) && off.has(d.otherKey))
      throw new Error("Bank feeds requires Bank import, which is not eligible for this industry.");
  }
  found.rules = rules;
  found.version += 1;
  history.unshift({
    id: seq++,
    action: "industry.features_set",
    entityId: data.code,
    reason: data.reason,
    actor: "Platform Owner",
    before,
    after: rulesObject(rules),
    at: now(),
  });
  rules = [];
  return { code: data.code, version: found.version, changed: data.changes.length };
}
export async function listFeatureRollouts({ data }: { data: { featureKey: string | null } }) {
  return {
    canManage: !params.has("readonly"),
    features: data.featureKey ? features.filter((f) => f.key === data.featureKey) : features,
    history: [features[3]!.current!],
    audit: [],
  };
}
const version = (
  no: number,
  status: string,
  limits: Record<string, { enabled: boolean; limit: number | null }>,
) => ({
  id: `v${no}-${status}`,
  versionNo: no,
  status,
  visibility: "live",
  reason: null,
  createdBy: null,
  createdAt: "2026-11-01T00:00:00Z",
  publishedAt: null,
  priceBook: true,
  editable: status === "draft",
  limits,
});
export async function getPlanFeatureMatrix() {
  return {
    canEdit: true,
    plans: [
      {
        code: "standard",
        name: "Standard",
        rank: 10,
        isPublic: true,
        isActive: true,
        versions: [version(1, "published", { bank_import: { enabled: true, limit: null } })],
      },
      {
        code: "pro",
        name: "Pro",
        rank: 20,
        isPublic: true,
        isActive: true,
        versions: [
          version(2, "published", {
            bank_import: { enabled: true, limit: null },
            bank_feeds: { enabled: true, limit: 5 },
          }),
          version(3, "draft", { bank_feeds: { enabled: true, limit: 10 } }),
        ],
      },
    ],
    features: features.map((f) => ({
      key: f.key,
      label: f.label,
      description: `${f.label} for StreakBooks.`,
      category: "module",
      module: f.module,
      metering: "none",
      availability: f.availability,
      defaultEnabled: false,
    })),
    dependencies,
    history: [],
  };
}
export async function draftPlanFeatures() {
  throw new Error("Not used in this fixture");
}
export async function updatePlanVersionFeatures() {
  throw new Error("Not used in this fixture");
}
export async function setFeatureRollout() {
  throw new Error("Not used in this fixture");
}
