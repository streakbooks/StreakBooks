import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (input: unknown) => unknown = (input) => input;
    const chain = {
      middleware() {
        return chain;
      },
      validator(fn: (input: unknown) => unknown) {
        validate = fn;
        return chain;
      },
      handler(fn: (args: { data: unknown; context: unknown }) => Promise<unknown>) {
        return async (args: { data: unknown; context: unknown }) =>
          fn({ ...args, data: validate(args.data) });
      },
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/assert-company-access", () => ({ assertCompanyPermission: vi.fn() }));
vi.mock("@/lib/documents/attachments.functions", () => ({ assertEntityAccess: vi.fn() }));

import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import { getDocumentIdpSupplierStatementReconciliation } from "./statement-reconciliation.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const tableData = new Map<string, unknown>();
const tableErrors = new Map<string, { message: string }>();
const filters = new Map<string, Array<[string, unknown]>>();

function query(table: string) {
  const result = { data: tableData.get(table) ?? [], error: tableErrors.get(table) ?? null };
  const q = {
    eq: vi.fn(),
    in: vi.fn(),
    neq: vi.fn(),
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    then: (resolve: (value: typeof result) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const method of [q.eq, q.neq, q.select, q.order, q.limit]) method.mockReturnValue(q);
  q.in.mockImplementation((column: string, value: unknown) => {
    const entries = filters.get(table) ?? [];
    entries.push([column, value]);
    filters.set(table, entries);
    return q;
  });
  q.eq.mockImplementation((column: string, value: unknown) => {
    const entries = filters.get(table) ?? [];
    entries.push([column, value]);
    filters.set(table, entries);
    return q;
  });
  return q;
}

const input = {
  companyId,
  supplierName: "Harbor Supply Ltd.",
  currency: "USD",
  lines: [
    {
      date: "2026-04-12",
      description: "Invoice HS-91",
      reference: "HS-91",
      totalMinor: 2640,
      currency: "USD",
    },
    {
      date: "2026-04-13",
      description: "Invoice HS-92",
      reference: "HS-92",
      totalMinor: 900,
      currency: "USD",
    },
    {
      date: "2026-04-14",
      description: "Credit note CN-54",
      reference: "CN-54",
      totalMinor: 400,
      currency: "USD",
    },
    {
      date: "2026-04-15",
      description: "Payment remittance PAY-88",
      reference: "PAY-88",
      totalMinor: 1200,
      currency: "USD",
    },
  ],
};

const run = (data: unknown) =>
  (getDocumentIdpSupplierStatementReconciliation as unknown as (args: unknown) => Promise<unknown>)(
    {
      data,
      context: { supabase: { from: vi.fn((table: string) => query(table)) } },
    },
  );

beforeEach(() => {
  vi.resetAllMocks();
  tableData.clear();
  tableErrors.clear();
  filters.clear();
  vi.mocked(assertCompanyPermission).mockResolvedValue(undefined);
  vi.mocked(assertEntityAccess).mockResolvedValue(undefined);
  tableData.set("contacts", [
    { id: "supplier-1", name: "Harbor Supply Ltd.", kind: "supplier", is_active: true },
  ]);
  tableData.set("purchase_bills", [
    {
      id: "bill-1",
      supplier_invoice_number: "HS-91",
      bill_date: "2026-04-12",
      total_minor: 2640,
      currency_code: "USD",
      status: "authorised",
    },
    {
      id: "bill-2",
      supplier_invoice_number: "HS-93",
      bill_date: "2026-04-14",
      total_minor: 3500,
      currency_code: "USD",
      status: "authorised",
    },
  ]);
  tableData.set("purchase_credit_notes", [
    {
      id: "credit-1",
      credit_number: "CN-54",
      credit_date: "2026-04-14",
      total_minor: 400,
      currency_code: "USD",
      status: "authorised",
    },
  ]);
  tableData.set("supplier_payments", [
    {
      id: "payment-1",
      reference: "PAY-88",
      payment_date: "2026-04-15",
      amount_minor: 1200,
      currency_code: "USD",
      status: "paid",
    },
  ]);
});

describe("tenant-scoped IDP supplier statement reconciliation", () => {
  it("matches bills, credits and posted payments and reports records absent from the statement", async () => {
    const result = (await run(input)) as {
      supplierMatched: boolean;
      lines: Array<{ status: string; record: { id: string; entryKind: string } | null }>;
      notOnStatement: Array<{ id: string; entryKind: string }>;
    };
    expect(assertEntityAccess).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "company",
      "manage",
    );
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.view",
    );
    expect(filters.get("purchase_bills")).toContainEqual(["company_id", companyId]);
    expect(filters.get("purchase_bills")).toContainEqual(["contact_id", "supplier-1"]);
    expect(filters.get("purchase_bills")).toContainEqual([
      "status",
      ["authorised", "partly_paid", "paid"],
    ]);
    expect(filters.get("purchase_credit_notes")).toContainEqual(["company_id", companyId]);
    expect(filters.get("purchase_credit_notes")).toContainEqual(["contact_id", "supplier-1"]);
    expect(filters.get("purchase_credit_notes")).toContainEqual(["currency_code", "USD"]);
    expect(filters.get("purchase_credit_notes")).toContainEqual([
      "status",
      ["authorised", "partly_paid", "paid"],
    ]);
    expect(filters.get("supplier_payments")).toContainEqual(["company_id", companyId]);
    expect(filters.get("supplier_payments")).toContainEqual(["contact_id", "supplier-1"]);
    expect(filters.get("supplier_payments")).toContainEqual(["currency_code", "USD"]);
    expect(filters.get("supplier_payments")).toContainEqual(["status", "paid"]);
    expect(result.supplierMatched).toBe(true);
    expect(result.lines[0]).toMatchObject({
      status: "matched",
      record: { id: "bill-1", entryKind: "bill" },
    });
    expect(result.lines[1]).toMatchObject({ status: "missing_in_books", record: null });
    expect(result.lines[2]).toMatchObject({
      status: "matched",
      record: { id: "credit-1", entryKind: "credit_note" },
    });
    expect(result.lines[3]).toMatchObject({
      status: "matched",
      record: { id: "payment-1", entryKind: "payment" },
    });
    expect(result.notOnStatement).toEqual([expect.objectContaining({ id: "bill-2" })]);
  });

  it("abstains when supplier identity is ambiguous", async () => {
    tableData.set("contacts", [
      { id: "supplier-1", name: "Harbor Supply Ltd.", kind: "supplier", is_active: true },
      { id: "supplier-2", name: "Harbor Supply Ltd.", kind: "supplier", is_active: true },
    ]);
    const result = (await run(input)) as { supplierMatched: boolean };
    expect(result.supplierMatched).toBe(false);
    expect(filters.has("purchase_bills")).toBe(false);
  });

  it("rejects invalid dates and mixed currencies", async () => {
    await expect(
      run({ ...input, lines: [{ ...input.lines[0], date: "2026-02-30" }] }),
    ).rejects.toThrow("valid date");
    await expect(
      run({ ...input, lines: [{ ...input.lines[0], currency: "EUR" }] }),
    ).rejects.toThrow("matching currency");
  });

  it("fails closed when a supplier-record module cannot be verified", async () => {
    tableErrors.set("supplier_payments", { message: "temporary read failure" });
    await expect(run(input)).rejects.toThrow("Could not verify supplier payments");
  });

  it("flags a partial comparison when a candidate module exceeds its scan cap", async () => {
    tableData.set(
      "purchase_credit_notes",
      Array.from({ length: 501 }, (_, index) => ({
        id: `credit-${index}`,
        credit_number: `CN-${index}`,
        credit_date: "2026-04-14",
        total_minor: 400,
        currency_code: "USD",
        status: "authorised",
      })),
    );
    const result = (await run(input)) as { scanTruncated: boolean };
    expect(result.scanTruncated).toBe(true);
  });
});
