import { describe, expect, it } from "vitest";
import {
  buildPaletteActions,
  filterPaletteActions,
  suggestedPaletteActions,
} from "./palette-items";
import { CREATE_ACTIONS } from "@/lib/create-new/registry";
import { createNavTarget } from "@/lib/create-new/menu";
import { sanitiseSearchTerm } from "./sanitise";

describe("command palette (U-07)", () => {
  const actions = buildPaletteActions(() => true, { requisitionsEnabled: true });
  it("checks parent permissions and keeps separate overview and tab targets", () => {
    const settingsOnly = buildPaletteActions((p) => p === "company.settings.edit");
    expect(settingsOnly.some((a) => a.href === "/purchases/settings")).toBe(false);
    expect(settingsOnly.some((a) => a.href === "/settings")).toBe(true);
    expect(actions.filter((a) => a.href === "/accounting")).toHaveLength(2);
    expect(actions.some((a) => a.label === "Purchases overview")).toBe(true);
  });
  it("hides both requisition destinations until enabled", () => {
    const requests = (items: typeof actions) =>
      items.filter((a) => a.href.startsWith("/purchases/requisitions"));
    expect(requests(buildPaletteActions(() => true))).toHaveLength(0);
    expect(requests(actions)).toHaveLength(2);
  });
  it("offers create shortcuts, pages and ready reports", () => {
    expect(actions.some((a) => a.id === "new-invoice" && a.href === "/sales/invoices/new")).toBe(
      true,
    );
    expect(actions.some((a) => a.group === "Go to" && a.href === "/reports")).toBe(true);
    expect(actions.some((a) => a.id === "report-profit-and-loss")).toBe(true);
    // link-only reports are not duplicated as runner reports
    expect(actions.some((a) => a.id === "report-bank-reconciliation")).toBe(false);
  });

  it("keeps Create destinations aligned with createNavTarget intents", () => {
    const claim = actions.find((a) => a.id === "new-expense-claim");
    expect(claim?.href).toBe("/expense-management/my-expenses/new");
    const salesReceipt = actions.find((a) => a.id === "new-sales-receipt");
    expect(salesReceipt?.href).toBe("/banking/money-documents/new");
    expect(salesReceipt?.search).toEqual({ kind: "sales_receipt" });
    const receivePayment = actions.find((a) => a.id === "new-receive-payment");
    expect(receivePayment?.href).toBe("/sales/receipts/new");
    expect(actions.some((a) => a.id === "new-manual-journal")).toBe(true);
    expect(actions.some((a) => a.id === "new-bank-transfer")).toBe(true);
    const salesOrder = actions.find((a) => a.id === "new-sales-order");
    expect(salesOrder?.href).toBe("/sales/orders/new");
    expect(actions.find((a) => a.id === "new-product")?.href).toBe("/products-services/new");
    expect(actions.find((a) => a.id === "new-customer")?.search).toEqual({ kind: "customer" });
    expect(actions.find((a) => a.id === "new-recurring-invoice")?.href).toBe(
      "/sales/recurring/new",
    );
  });

  it("derives runnable Create destinations from the canonical registry", () => {
    for (const action of CREATE_ACTIONS.filter((item) => item.availability === "ready")) {
      const target = createNavTarget(action);
      if (target.kind !== "route") continue;
      const id =
        action.id === "reimbursement"
          ? "new-expense-claim"
          : `new-${action.id.replaceAll("_", "-")}`;
      expect(actions.find((item) => item.id === id)).toMatchObject({
        group: "Create",
        href: target.to,
        permission: action.permission,
      });
    }
  });

  it("hides command actions without the user's permission", () => {
    const visible = buildPaletteActions((permission) =>
      ["purchases.view", "reports.view"].includes(permission),
    );
    expect(visible.some((item) => item.id === "new-bill")).toBe(false);
    expect(visible.some((item) => item.href === "/purchases/orders")).toBe(true);
    expect(visible.some((item) => item.id === "report-profit-and-loss")).toBe(true);
  });
  it("matches every word against label and keywords", () => {
    expect(filterPaletteActions(actions, "new bill").map((a) => a.id)).toContain("new-bill");
    expect(
      filterPaletteActions(actions, "aged rec").some((a) => a.id === "report-aged-receivables"),
    ).toBe(true);
    expect(filterPaletteActions(actions, "zzzz")).toEqual([]);
    expect(filterPaletteActions(actions, "   ")).toEqual([]);
  });
});

describe("palette suggestions", () => {
  it("offers create shortcuts and pages before anything is typed", () => {
    const s = suggestedPaletteActions(buildPaletteActions(() => true));
    expect(s.some((a) => a.group === "Create")).toBe(true);
    expect(s.some((a) => a.group === "Go to")).toBe(true);
    expect(s.every((a) => a.group !== "Reports")).toBe(true);
  });
});

describe("search term sanitiser", () => {
  it("removes filter-breaking characters", () => {
    expect(sanitiseSearchTerm('INV-1),name.eq.x"')).toBe("INV-1 name.eq.x");
    expect(sanitiseSearchTerm("50%_off")).toBe("50 off");
  });
});
it("filters receiving commands by parent access and inspection policy", () => {
  const queues = (view: boolean, inspectionEnabled: boolean) =>
    buildPaletteActions((p) => view && p === "purchases.view", { inspectionEnabled }).flatMap(
      (a) => (a.search?.["queue"] ? [a.search["queue"]] : []),
    );
  expect(queues(false, true)).toEqual([]);
  expect(queues(true, false)).toEqual([
    "unallocated",
    "pending",
    "outstanding",
    "billable",
    "late",
  ]);
  expect(queues(true, true)).toContain("inspection");
});
