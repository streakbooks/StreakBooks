import { describe, expect, it } from "vitest";
import {
  accessHistoryTitle,
  auditActionLabel,
  auditChangeSummary,
  auditLoadErrorMessage,
  auditRange,
  groupCatalogue,
  parseAccessSearch,
  parseAuditSearch,
  saveRoleInput,
  withViewPermissions,
  type PermissionEntry,
} from "./access";

const catalogue: PermissionEntry[] = [
  { key: "billing.view", area: "Billing", label: "See billing", privileged: false },
  { key: "billing.manage", area: "Billing", label: "Change billing", privileged: true },
  { key: "audit.view", area: "Settings", label: "Search audit", privileged: false },
];

describe("permissions", () => {
  it("groups the catalogue by area in order", () => {
    expect(groupCatalogue(catalogue).map((g) => [g.area, g.entries.length])).toEqual([
      ["Billing", 2],
      ["Settings", 1],
    ]);
  });
  it("adds the matching view permission when manage is chosen", () => {
    expect(withViewPermissions(["billing.manage"], catalogue)).toEqual([
      "billing.view",
      "billing.manage",
    ]);
    expect(withViewPermissions(["audit.view"], catalogue)).toEqual(["audit.view"]);
  });
  it("validates role input", () => {
    const base = {
      id: null,
      name: "Approvals desk",
      permissions: ["approvals.view"],
      reason: "Desk",
    };
    expect(saveRoleInput.safeParse(base).success).toBe(true);
    expect(saveRoleInput.safeParse({ ...base, permissions: [] }).success).toBe(false);
    expect(saveRoleInput.safeParse({ ...base, permissions: ["drop table"] }).success).toBe(false);
    expect(saveRoleInput.safeParse({ ...base, name: "ab" }).success).toBe(false);
  });
});

describe("audit search", () => {
  it("keeps valid filters only", () => {
    expect(
      parseAuditSearch({
        category: "security",
        action: " role. ",
        from: "2026-11-01",
        to: "nope",
        page: "2",
      }),
    ).toEqual({ category: "security", action: "role.", from: "2026-11-01", page: 2 });
    expect(parseAuditSearch({ category: "x", page: "1" })).toEqual({});
  });
  it("turns days into a half-open UTC range", () => {
    expect(auditRange({ from: "2026-11-01", to: "2026-11-30" })).toEqual({
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-12-01T00:00:00.000Z",
    });
    expect(auditRange({})).toEqual({ from: null, to: null });
  });
  it("parses access tabs", () => {
    expect(parseAccessSearch({ tab: "roles" })).toEqual({ tab: "roles" });
    expect(parseAccessSearch({ tab: "staff" })).toEqual({});
  });
});

describe("audit log readability", () => {
  it("turns action keys into words", () => {
    expect(auditActionLabel("role.save")).toBe("Role saved");
    expect(auditActionLabel("addon.cancelled")).toBe("Add-on ended");
    expect(auditActionLabel("offer.rejected")).toBe("Offer declined by customer");
    expect(auditActionLabel("subscription.extend_trial")).toBe("Subscription trial extended");
    expect(auditActionLabel("mystery.thing_done")).toBe("Mystery thing done");
  });

  it("summarises what changed between snapshots", () => {
    const before = { name: "QA", permissions: ["a.view", "a.manage"], updated_at: "x" };
    const after = { name: "QA", permissions: ["a.view", "b.view"], updated_at: "y" };
    expect(auditChangeSummary(before, after)).toEqual([
      "permissions added: b.view",
      "permissions removed: a.manage",
    ]);
    expect(auditChangeSummary({ status: "active" }, { status: "suspended" })).toEqual([
      "status: active → suspended",
    ]);
    expect(auditChangeSummary(null, { a: 1 })).toEqual(["Created"]);
    expect(auditChangeSummary({ a: 1 }, { a: 1 })).toEqual([]);
  });

  it("never shows raw database errors", () => {
    expect(
      auditLoadErrorMessage(new Error("canceling statement due to statement timeout")),
    ).toMatch(/shorter date range/);
    expect(auditLoadErrorMessage(new Error("relation x does not exist"))).not.toMatch(/relation/);
  });

  it("describes role changes in the access history", () => {
    const base = { id: 1, entityId: "r", reason: "x", actor: "A", at: "2026-12-06T00:00:00Z" };
    expect(
      accessHistoryTitle({
        ...base,
        action: "role.save",
        entityLabel: "QA Read Only",
        changes: { added: ["a", "b", "c"], removed: [], created: true },
      }),
    ).toBe("Role 'QA Read Only' created: 3 permissions");
    expect(
      accessHistoryTitle({
        ...base,
        action: "role.save",
        entityLabel: "QA Read Only",
        changes: { added: [], removed: ["businesses.manage"], created: false },
      }),
    ).toBe("Role 'QA Read Only' updated: removed businesses.manage");
    expect(accessHistoryTitle({ ...base, action: "role.assign", entityLabel: "Gulshan" })).toBe(
      "Role assigned to Gulshan",
    );
  });
});
