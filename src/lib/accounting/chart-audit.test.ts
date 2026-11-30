import { describe, expect, it } from "vitest";
import { auditChanges, isCoaAuditAction, toSnapshot } from "@/lib/accounting/chart-audit";

describe("Chart of Accounts audit changes", () => {
  it("lists only the fields set on creation", () => {
    const changes = auditChanges(null, {
      code: "1200",
      name: "Main bank",
      description: null,
      kind: "bank",
      is_header: false,
      active: true,
    });
    expect(changes.map((c) => c.label)).toEqual(["Code", "Name", "Account type", "Status"]);
    expect(changes.find((c) => c.field === "kind")?.to).toBe("bank");
  });

  it("reports before and after values for an edit", () => {
    const changes = auditChanges(
      { code: "1200", name: "Bank", description: "Old", active: true },
      { code: "1200", name: "Main bank", description: "New", active: true },
    );
    expect(changes).toEqual([
      { field: "name", label: "Name", from: "Bank", to: "Main bank" },
      { field: "description", label: "Description", from: "Old", to: "New" },
    ]);
  });

  it("describes archive and restore as status changes", () => {
    expect(auditChanges({ active: true }, { active: false })).toEqual([
      { field: "active", label: "Status", from: "Active", to: "Archived" },
    ]);
  });

  it("resolves id fields to labels and never shows a raw id", () => {
    const parentA = "11111111-1111-4111-8111-111111111111";
    const parentB = "22222222-2222-4222-8222-222222222222";
    const labels = new Map([[parentA, "6000 Travel"]]);
    const [change] = auditChanges({ parent_id: parentA }, { parent_id: parentB }, (_f, id) =>
      labels.get(id),
    );
    expect(change).toEqual({
      field: "parent_id",
      label: "Parent account",
      from: "6000 Travel",
      to: "Another account",
    });
  });

  it("does not invent changes for fields older audit rows never recorded", () => {
    expect(
      auditChanges(
        { code: "1200", name: "Bank", kind: "bank", active: true },
        { code: "1200", name: "Bank", kind: "bank", active: true, description: "Added later" },
      ),
    ).toEqual([]);
  });

  it("ignores non-scalar snapshot values and unknown actions", () => {
    expect(toSnapshot({ code: "1", nested: { a: 1 }, list: [1] })).toEqual({ code: "1" });
    expect(toSnapshot(["x"])).toBeNull();
    expect(isCoaAuditAction("ARCHIVE")).toBe(true);
    expect(isCoaAuditAction("DELETE")).toBe(false);
  });
});
