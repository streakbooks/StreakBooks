import { describe, expect, it } from "vitest";
import {
  getMessagingRecordAdapter,
  MESSAGING_RECORD_ADAPTERS,
  resolveRecordDiscussionVisibility,
} from "./module-adapters";

describe("messaging module adapters", () => {
  it("registers core record types", () => {
    expect(getMessagingRecordAdapter("sales_invoice")?.allowExternal).toBe(true);
    expect(getMessagingRecordAdapter("sales_quote")?.buildDeepLink("abc")).toBe(
      "/sales/quotes/abc",
    );
    expect(getMessagingRecordAdapter("sales_credit_note")?.buildDeepLink("abc")).toBe(
      "/sales/credit-notes/abc",
    );
    expect(getMessagingRecordAdapter("journal")?.allowExternal).toBe(false);
    expect(getMessagingRecordAdapter("expense_claim")?.allowExternal).toBe(false);
    expect(getMessagingRecordAdapter("supplier_payment")?.buildDeepLink("abc")).toBe(
      "/purchases/payments/abc",
    );
    expect(getMessagingRecordAdapter("sales_receipt")?.buildDeepLink("abc")).toBe(
      "/sales/receipts/abc",
    );
    expect(getMessagingRecordAdapter("hr_leave_request")?.defaultVisibility).toBe("hr_private");
    expect(getMessagingRecordAdapter("advisor_engagement")?.defaultVisibility).toBe("advisor");
  });

  it("builds deep links without leaking other tenants", () => {
    for (const adapter of MESSAGING_RECORD_ADAPTERS) {
      const link = adapter.buildDeepLink("00000000-0000-4000-8000-000000000001");
      expect(link.startsWith("/")).toBe(true);
      expect(link).toContain("00000000-0000-4000-8000-000000000001");
    }
  });

  it("fails closed for unsupported or cross-module discussion visibility", () => {
    const invoice = getMessagingRecordAdapter("sales_invoice")!;
    expect(resolveRecordDiscussionVisibility(invoice, undefined)).toBe("internal");
    expect(resolveRecordDiscussionVisibility(invoice, "internal")).toBe("internal");
    expect(() => resolveRecordDiscussionVisibility(invoice, "customer")).toThrow(/portal/i);
    expect(() => resolveRecordDiscussionVisibility(invoice, "vendor")).toThrow(/portal/i);
    expect(() => resolveRecordDiscussionVisibility(invoice, "hr_private")).toThrow(/record type/i);
    expect(() => resolveRecordDiscussionVisibility(invoice, "unknown")).toThrow(/unsupported/i);
  });

  it("allows only the record adapter's explicit restricted scope", () => {
    const leave = getMessagingRecordAdapter("hr_leave_request")!;
    expect(resolveRecordDiscussionVisibility(leave, "hr_private")).toBe("hr_private");
    expect(() => resolveRecordDiscussionVisibility(leave, "restricted_management")).toThrow(
      /record type/i,
    );
  });
});
