// In-memory access administration and audit log for the fixtures. The SQL rules (catalogue
// validation, owner-only changes, unchanged built-in decisions, audit permissions) are tested in
// tests/integration/platform-access-admin.sql.
import type { AccessOverview, AuditPage, AuditRow } from "../../src/lib/platform/access";

const params = new URLSearchParams(location.search);
const owner = !params.has("viewonly");
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
const catalogue: AccessOverview["catalogue"] = [
  ["overview.view", "Overview", "See platform overview and metrics"],
  ["billing.view", "Billing", "See prices, payments, invoices and revenue"],
  ["billing.manage", "Billing", "Change plans, prices and subscriptions"],
  ["approvals.view", "Approvals", "See requests waiting for a second person"],
  ["approvals.manage", "Approvals", "Approve or reject high-risk requests"],
  ["roles.view", "Settings", "See roles, assignments and staff access"],
  ["roles.manage", "Settings", "Reserved: only platform owners change roles"],
  ["audit.view", "Settings", "Search the administrative audit log"],
].map(([key, area, label]) => ({
  key: key!,
  area: area!,
  label: label!,
  privileged: key!.endsWith(".manage"),
}));
const data: AccessOverview = {
  canManage: owner,
  me: "00000000-0000-4000-8000-000000000001",
  catalogue,
  builtinRoles: [
    {
      role: "platform_owner",
      label: "Platform owner",
      permissions: catalogue.map((c) => c.key),
      holders: 1,
    },
    {
      role: "platform_finance",
      label: "Finance",
      permissions: ["overview.view", "billing.view", "billing.manage", "approvals.view"],
      holders: 1,
    },
  ],
  customRoles: [
    {
      id: "60000000-0000-4000-8000-000000000001",
      name: "Auditor",
      permissions: ["audit.view", "overview.view"],
      createdAt: day(-40),
      assignments: 0,
    },
  ],
  staff: [
    {
      userId: "00000000-0000-4000-8000-000000000001",
      name: "Priya Owner",
      email: "priya@streakbooks.test",
      builtinRole: "platform_owner",
      customRoles: [],
      mfa: true,
      status: "active",
      lastSignInAt: day(0),
    },
    {
      userId: "00000000-0000-4000-8000-000000000002",
      name: "Femi Finance",
      email: "femi@streakbooks.test",
      builtinRole: "platform_finance",
      customRoles: [],
      mfa: false,
      status: "active",
      lastSignInAt: null,
    },
  ],
  history: [
    {
      id: 1,
      action: "role.save",
      entityId: "60000000-0000-4000-8000-000000000001",
      reason: "Quarterly audit",
      actor: "Priya Owner",
      at: day(-40),
    },
  ],
};
let seq = 2;
const requireOwner = () => {
  if (!owner) throw new Error("Only a platform owner can change roles");
};
const log = (action: string, entityId: string, reason: string) =>
  data.history.unshift({ id: ++seq, action, entityId, reason, actor: "Priya Owner", at: day(0) });

export async function getAccessOverview(): Promise<AccessOverview> {
  return JSON.parse(JSON.stringify(data)) as AccessOverview;
}
export async function savePlatformRole({
  data: input,
}: {
  data: { id: string | null; name: string; permissions: string[]; reason: string };
}) {
  requireOwner();
  if (
    data.customRoles.some(
      (r) => r.name.toLowerCase() === input.name.toLowerCase() && r.id !== input.id,
    )
  ) {
    throw new Error("A platform role with that name already exists");
  }
  const existing = data.customRoles.find((r) => r.id === input.id);
  if (existing) Object.assign(existing, { name: input.name, permissions: input.permissions });
  else
    data.customRoles.push({
      id: `60000000-0000-4000-8000-00000000000${++seq}`,
      name: input.name,
      permissions: input.permissions,
      createdAt: day(0),
      assignments: 0,
    });
  log("role.save", input.id ?? "new", input.reason);
  return { id: input.id ?? "new", name: input.name };
}
export async function assignPlatformRole({
  data: input,
}: {
  data: { userId: string; roleId: string; reason: string };
}) {
  requireOwner();
  const staff = data.staff.find((s) => s.userId === input.userId)!;
  const role = data.customRoles.find((r) => r.id === input.roleId)!;
  if (staff.customRoles.some((r) => r.roleId === role.id))
    throw new Error("The user already has this role");
  const id = `61000000-0000-4000-8000-00000000000${++seq}`;
  staff.customRoles.push({
    assignmentId: id,
    roleId: role.id,
    name: role.name,
    assignedAt: day(0),
  });
  role.assignments += 1;
  log("role.assign", id, input.reason);
  return { id };
}
export async function revokePlatformRole({
  data: input,
}: {
  data: { id: string; reason: string };
}) {
  requireOwner();
  for (const s of data.staff)
    s.customRoles = s.customRoles.filter((r) => r.assignmentId !== input.id);
  log("role.revoke", input.id, input.reason);
  return { id: input.id, revoked: true };
}

const audit: AuditRow[] = Array.from({ length: 55 }, (_, i) => ({
  id: 100 - i,
  action: i === 0 ? "role.assign" : i % 2 ? "plan.updated" : "coupon.saved",
  category: i === 0 ? "security" : i % 2 ? "configuration" : "commercial",
  entityType: i === 0 ? "platform_role_assignment" : i % 2 ? "plan" : "coupon",
  entityId: i % 2 ? "growth" : "SPRING10",
  reason: i === 0 ? "Joined approvals desk" : `Change ${i}`,
  actor: i % 3 ? "Priya Owner" : "Femi Finance",
  before: i === 0 ? null : { maxRedemptions: 100 },
  after: i === 0 ? { roleName: "Approvals desk" } : { maxRedemptions: 200 },
  at: day(-i),
  rowHash: "a1b2c3",
}));
export async function searchAuditLog({
  data: input,
}: {
  data: {
    category: string | null;
    action: string | null;
    actor: string | null;
    from: string | null;
    to: string | null;
    page: number;
  };
}): Promise<AuditPage> {
  if (params.has("auditfail")) throw new Error("Audit unavailable");
  const rows = audit.filter(
    (r) =>
      (!input.category || r.category === input.category) &&
      (!input.action || r.action.startsWith(input.action)) &&
      (!input.actor || (r.actor ?? "").toLowerCase().includes(input.actor.toLowerCase())) &&
      (!input.from || r.at >= input.from) &&
      (!input.to || r.at < input.to),
  );
  return {
    total: rows.length,
    page: input.page,
    pageSize: 50,
    rows: rows.slice(input.page * 50, input.page * 50 + 50),
  };
}
