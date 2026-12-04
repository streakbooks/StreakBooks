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
import { getDocumentIdpDuplicateSuggestions } from "./duplicate-suggestions.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const queryData = new Map<string, unknown>();
const queriedTables: string[] = [];
const filters = new Map<string, Array<[string, unknown]>>();
const grantedPermissions = new Set<string>();

function makeQuery(table: string) {
  const result = { data: queryData.get(table) ?? [], error: null };
  const query = {
    eq: vi.fn(),
    in: vi.fn(),
    neq: vi.fn(),
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    then: (resolve: (value: typeof result) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const method of [query.eq, query.in, query.neq, query.select, query.order, query.limit])
    method.mockReturnValue(query);
  query.eq.mockImplementation((column: string, value: unknown) => {
    const existing = filters.get(table) ?? [];
    existing.push([column, value]);
    filters.set(table, existing);
    return query;
  });
  query.neq.mockImplementation((column: string, value: unknown) => {
    const existing = filters.get(table) ?? [];
    existing.push([`neq:${column}`, value]);
    filters.set(table, existing);
    return query;
  });
  queriedTables.push(table);
  return query;
}

const input = {
  companyId,
  counterpartyName: "Harbor Supply Ltd.",
  reference: "HS-2026/91",
  date: "2026-04-12",
  totalMinor: 2640,
  currency: "USD",
};

const run = (data: unknown) =>
  (getDocumentIdpDuplicateSuggestions as unknown as (args: unknown) => Promise<unknown>)({
    data,
    context: {
      supabase: {
        from: vi.fn((table: string) => makeQuery(table)),
        rpc: vi.fn(async (_name: string, args: { _permission: string }) => ({
          data: grantedPermissions.has(args._permission),
          error: null,
        })),
      },
    },
  });

beforeEach(() => {
  vi.resetAllMocks();
  queryData.clear();
  queriedTables.length = 0;
  filters.clear();
  grantedPermissions.clear();
  vi.mocked(assertCompanyPermission).mockResolvedValue(undefined);
  vi.mocked(assertEntityAccess).mockResolvedValue(undefined);
  queryData.set("contacts", [{ id: "supplier-1", name: "Harbor Supply Limited" }]);
  queryData.set("purchase_bills", [
    {
      id: "bill-1",
      supplier_invoice_number: "hs 2026 91",
      bill_date: "2026-04-12",
      total_minor: 2640,
      currency_code: "USD",
      status: "authorised",
    },
  ]);
  queryData.set("purchase_expenses", [
    {
      id: "expense-1",
      reference: "HS-2026-91",
      expense_date: "2026-04-12",
      total_minor: 2640,
      currency_code: "USD",
      status: "posted",
    },
  ]);
});

describe("tenant-scoped IDP duplicate suggestions", () => {
  it("checks visible supplier bills and purchase expenses with same-company filters", async () => {
    const result = (await run(input)) as {
      counterpartyMatched: boolean;
      matches: Array<{ documentId: string; entityType: string; reasons: string[] }>;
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
    expect(result.counterpartyMatched).toBe(true);
    expect(
      result.matches.map(({ documentId, entityType }) => ({ documentId, entityType })),
    ).toEqual([
      { documentId: "bill-1", entityType: "purchase_bill" },
      { documentId: "expense-1", entityType: "purchase_expense" },
    ]);
    expect(queriedTables).toEqual(["contacts", "purchase_bills", "purchase_expenses"]);
    for (const table of ["contacts", "purchase_bills", "purchase_expenses"]) {
      expect(filters.get(table)).toContainEqual(["company_id", companyId]);
    }
    expect(filters.get("purchase_bills")).toContainEqual(["contact_id", "supplier-1"]);
    expect(filters.get("purchase_expenses")).toContainEqual(["contact_id", "supplier-1"]);
  });

  it("abstains before querying financial records for ambiguous supplier identities", async () => {
    queryData.set("contacts", [
      { id: "supplier-1", name: "Harbor Supply Ltd." },
      { id: "supplier-2", name: "Harbor Supply Limited" },
    ]);
    const result = (await run(input)) as { counterpartyMatched: boolean; matches: unknown[] };
    expect(result).toEqual({
      counterpartyMatched: false,
      expenseClaimsChecked: false,
      scanTruncated: false,
      matches: [],
    });
    expect(queriedTables).toEqual(["contacts"]);
  });

  it("signals when a supplier record set exceeds the bounded scan", async () => {
    queryData.set(
      "purchase_bills",
      Array.from({ length: 501 }, (_, index) => ({
        id: `bill-${index}`,
        supplier_invoice_number: `OTHER-${index}`,
        bill_date: "2026-01-01",
        total_minor: 1,
        currency_code: "USD",
        status: "authorised",
      })),
    );
    queryData.set("purchase_expenses", []);
    const result = (await run(input)) as { scanTruncated: boolean; matches: unknown[] };
    expect(result.scanTruncated).toBe(true);
    expect(result.matches).toEqual([]);
  });

  it("searches visible expense claims with company filters when that module grants access", async () => {
    queryData.set("contacts", []);
    grantedPermissions.add("expenses.view");
    queryData.set("expense_claim_lines", [
      {
        id: "claim-line-1",
        claim_id: "claim-1",
        expense_date: "2026-04-12",
        merchant_name: "Harbor Supply",
        receipt_number: "HS 2026 91",
        gross_minor: 2640,
        currency_code: "USD",
        expense_claims: { id: "claim-1", approval_status: "approved" },
      },
    ]);
    const result = (await run(input)) as {
      counterpartyMatched: boolean;
      expenseClaimsChecked: boolean;
      matches: Array<{ documentId: string; entityType: string }>;
    };
    expect(result.counterpartyMatched).toBe(false);
    expect(result.expenseClaimsChecked).toBe(true);
    expect(result.matches).toEqual([
      expect.objectContaining({ documentId: "claim-1", entityType: "expense_claim_line" }),
    ]);
    expect(queriedTables).toEqual(["contacts", "expense_claim_lines"]);
    expect(filters.get("expense_claim_lines")).toContainEqual(["company_id", companyId]);
    expect(filters.get("expense_claim_lines")).toContainEqual([
      "expense_claims.company_id",
      companyId,
    ]);
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "expenses.view",
    );
  });

  it("checks customer invoices only with sales permission and company/contact filters", async () => {
    queryData.set("contacts", [{ id: "customer-1", name: "Northstar Studio Ltd" }]);
    queryData.set("sales_invoices", [
      {
        id: "sales-invoice-1",
        invoice_number: "SI 42",
        invoice_date: "2026-04-12",
        total_minor: 2640,
        currency_code: "USD",
        status: "authorised",
      },
    ]);
    const result = (await run({
      ...input,
      counterpartyName: "Northstar Studio",
      counterpartyType: "customer",
      reference: "SI-42",
    })) as {
      counterpartyMatched: boolean;
      expenseClaimsChecked: boolean;
      matches: Array<{ documentId: string; entityType: string; reasons: string[] }>;
    };
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "sales.view",
    );
    expect(result).toMatchObject({
      counterpartyMatched: true,
      expenseClaimsChecked: false,
      matches: [
        {
          documentId: "sales-invoice-1",
          entityType: "sales_invoice",
          reasons: ["counterparty_reference", "counterparty_amount_date"],
        },
      ],
    });
    expect(queriedTables).toEqual(["contacts", "sales_invoices"]);
    expect(filters.get("sales_invoices")).toContainEqual(["company_id", companyId]);
    expect(filters.get("sales_invoices")).toContainEqual(["contact_id", "customer-1"]);
    expect(filters.get("sales_invoices")).toContainEqual(["neq:status", "void"]);
  });

  it("does not query sales records when sales permission is denied", async () => {
    vi.mocked(assertCompanyPermission).mockRejectedValueOnce(new Error("Forbidden"));
    await expect(run({ ...input, counterpartyType: "customer" })).rejects.toThrow("Forbidden");
    expect(queriedTables).toEqual([]);
  });

  it("checks submitter-visible claims without granting broader expense visibility", async () => {
    queryData.set("contacts", []);
    grantedPermissions.add("expenses.submit");
    queryData.set("expense_claim_lines", [
      {
        id: "claim-line-own",
        claim_id: "claim-own",
        expense_date: "2026-04-12",
        merchant_name: "Harbor Supply",
        receipt_number: "HS 2026 91",
        gross_minor: 2640,
        currency_code: "USD",
        expense_claims: { id: "claim-own", approval_status: "submitted" },
      },
    ]);
    const result = (await run(input)) as { expenseClaimsChecked: boolean };
    expect(result.expenseClaimsChecked).toBe(true);
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "expenses.submit",
    );
    expect(assertCompanyPermission).not.toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "expenses.view",
    );
    expect(queriedTables).toEqual(["contacts", "expense_claim_lines"]);
  });

  it("rejects invalid dates and does not query company data after permission denial", async () => {
    await expect(run({ ...input, date: "2026-02-30" })).rejects.toThrow("Document date");
    vi.mocked(assertCompanyPermission).mockRejectedValueOnce(new Error("Forbidden"));
    await expect(run(input)).rejects.toThrow("Forbidden");
    expect(queriedTables).toEqual([]);
  });
});
