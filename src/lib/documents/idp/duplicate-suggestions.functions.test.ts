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
  queriedTables.push(table);
  return query;
}

const input = {
  companyId,
  supplierName: "Harbor Supply Ltd.",
  reference: "HS-2026/91",
  date: "2026-04-12",
  totalMinor: 2640,
  currency: "USD",
};

const run = (data: unknown) =>
  (getDocumentIdpDuplicateSuggestions as unknown as (args: unknown) => Promise<unknown>)({
    data,
    context: { supabase: { from: vi.fn((table: string) => makeQuery(table)) } },
  });

beforeEach(() => {
  vi.resetAllMocks();
  queryData.clear();
  queriedTables.length = 0;
  filters.clear();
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
      supplierMatched: boolean;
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
    expect(result.supplierMatched).toBe(true);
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
    const result = (await run(input)) as { supplierMatched: boolean; matches: unknown[] };
    expect(result).toEqual({ supplierMatched: false, scanTruncated: false, matches: [] });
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

  it("rejects invalid dates and does not query company data after permission denial", async () => {
    await expect(run({ ...input, date: "2026-02-30" })).rejects.toThrow("Document date");
    vi.mocked(assertCompanyPermission).mockRejectedValueOnce(new Error("Forbidden"));
    await expect(run(input)).rejects.toThrow("Forbidden");
    expect(queriedTables).toEqual([]);
  });
});
