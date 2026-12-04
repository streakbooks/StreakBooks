import { describe, expect, it } from "vitest";
import { findAccountingDuplicateSignals, type DuplicateCandidate } from "./duplicate-suggestions";

const base: Omit<DuplicateCandidate, "documentId" | "entityType"> = {
  supplierId: "supplier-1",
  supplierName: "Harbor Supply Ltd.",
  reference: "HS-2026/91",
  totalMinor: 2640,
  currency: "USD",
  date: "2026-04-12",
};

describe("findAccountingDuplicateSignals", () => {
  it("matches normalized supplier references across bills and expenses", () => {
    const signals = findAccountingDuplicateSignals(base, [
      { ...base, documentId: "expense-1", entityType: "purchase_expense", reference: "hs 2026 91" },
    ]);
    expect(signals).toMatchObject([
      { documentId: "expense-1", entityType: "purchase_expense", confidence: 0.98 },
    ]);
    expect(signals[0]?.reasons).toEqual(["supplier_reference", "supplier_amount_date"]);
  });

  it("matches an identical supplier, currency, amount and date without a reference", () => {
    const signals = findAccountingDuplicateSignals({ ...base, reference: null }, [
      { ...base, documentId: "bill-1", entityType: "purchase_bill", reference: null },
    ]);
    expect(signals[0]).toMatchObject({ confidence: 0.86, reasons: ["supplier_amount_date"] });
  });

  it("matches receipt claim lines across the expense-management boundary", () => {
    const signals = findAccountingDuplicateSignals(base, [
      {
        ...base,
        documentId: "claim-1",
        entityType: "expense_claim_line",
        supplierId: null,
        supplierName: "Harbor Supply",
        reference: "HS 2026 91",
      },
    ]);
    expect(signals[0]).toMatchObject({
      documentId: "claim-1",
      entityType: "expense_claim_line",
      reasons: ["supplier_reference", "supplier_amount_date"],
    });
  });

  it("abstains on conflicting suppliers, amount, currency or date", () => {
    const noReference = { ...base, reference: null };
    const signals = findAccountingDuplicateSignals(noReference, [
      {
        ...base,
        documentId: "other-supplier",
        entityType: "purchase_bill",
        supplierName: "Other Co",
      },
      { ...base, documentId: "other-id", entityType: "purchase_bill", supplierId: "supplier-2" },
      {
        ...base,
        documentId: "other-amount",
        entityType: "purchase_bill",
        reference: null,
        totalMinor: 2641,
      },
      {
        ...base,
        documentId: "other-date",
        entityType: "purchase_bill",
        reference: null,
        date: "2026-04-13",
      },
      {
        ...base,
        documentId: "other-currency",
        entityType: "purchase_bill",
        reference: null,
        currency: "EUR",
      },
    ]);
    expect(signals).toEqual([]);
  });
});
