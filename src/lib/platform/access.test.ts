import { describe, expect, it } from "vitest";
import {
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
