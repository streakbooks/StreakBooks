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
import { getDocumentIdpAccountSuggestions } from "./coding.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const queryData = new Map<string, unknown[]>();
const queries: Array<{
  table: string;
  eq: ReturnType<typeof vi.fn>;
  in: ReturnType<typeof vi.fn>;
  not: ReturnType<typeof vi.fn>;
}> = [];

function makeQuery(table: string) {
  const result = { data: queryData.get(table) ?? [], error: null };
  const query = {
    eq: vi.fn(),
    in: vi.fn(),
    not: vi.fn(),
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    then: (resolve: (value: typeof result) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const method of [query.eq, query.in, query.not, query.select, query.order, query.limit])
    method.mockReturnValue(query);
  queries.push({ table, eq: query.eq, in: query.in, not: query.not });
  return query;
}

const run = (data: unknown) =>
  (getDocumentIdpAccountSuggestions as unknown as (args: unknown) => Promise<unknown>)({
    data,
    context: { supabase: { from: vi.fn((table: string) => makeQuery(table)) } },
  });

beforeEach(() => {
  vi.resetAllMocks();
  queryData.clear();
  queries.length = 0;
  vi.mocked(assertCompanyPermission).mockResolvedValue(undefined);
  vi.mocked(assertEntityAccess).mockResolvedValue(undefined);
  queryData.set("contacts", [{ id: "supplier-1", name: "Harbor Supply Ltd" }]);
  queryData.set("accounts", [
    { id: "expense-1", code: "6100", name: "Office expenses", account_type: "expense" },
  ]);
  queryData.set("purchase_bills", [
    {
      purchase_bill_lines: [{ description: "Monthly office paper", account_id: "expense-1" }],
    },
  ]);
});

describe("tenant-scoped document GL suggestions", () => {
  it("ranks active accounts only from this supplier's posted bills", async () => {
    const result = (await run({
      companyId,
      supplierName: "Harbor Supply Ltd",
      descriptions: ["Monthly office paper"],
    })) as {
      supplier: { supplierId: string };
      lines: Array<{ candidates: Array<{ accountId: string; acceptedCount: number }> }>;
    };

    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.view",
    );
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "accounting.view",
    );
    expect(assertEntityAccess).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "company",
      "manage",
    );
    expect(result.supplier.supplierId).toBe("supplier-1");
    expect(result.lines[0]?.candidates[0]).toMatchObject({
      accountId: "expense-1",
      acceptedCount: 1,
    });

    const billQuery = queries.find((query) => query.table === "purchase_bills")!;
    expect(billQuery.eq.mock.calls).toContainEqual(["company_id", companyId]);
    expect(billQuery.eq.mock.calls).toContainEqual(["contact_id", "supplier-1"]);
    expect(billQuery.eq.mock.calls).toContainEqual(["purchase_bill_lines.company_id", companyId]);
    expect(billQuery.in.mock.calls).toContainEqual([
      "status",
      ["authorised", "partly_paid", "paid"],
    ]);
    expect(billQuery.not.mock.calls).toContainEqual(["posted_journal_id", "is", null]);
  });

  it("checks both visibility permissions before querying accounting data", async () => {
    vi.mocked(assertCompanyPermission)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Forbidden"));
    const from = vi.fn((table: string) => makeQuery(table));
    await expect(
      (getDocumentIdpAccountSuggestions as unknown as (args: unknown) => Promise<unknown>)({
        data: { companyId, supplierName: "Harbor Supply Ltd", descriptions: ["Paper"] },
        context: { supabase: { from } },
      }),
    ).rejects.toThrow("Forbidden");
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects more than 50 descriptions before database access", async () => {
    const from = vi.fn((table: string) => makeQuery(table));
    await expect(
      (getDocumentIdpAccountSuggestions as unknown as (args: unknown) => Promise<unknown>)({
        data: {
          companyId,
          supplierName: "Harbor Supply Ltd",
          descriptions: Array.from({ length: 51 }, () => "Paper"),
        },
        context: { supabase: { from } },
      }),
    ).rejects.toThrow("up to 50");
    expect(from).not.toHaveBeenCalled();
  });
});
