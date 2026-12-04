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
import { getDocumentIdpTaxSuggestions } from "./tax-suggestions.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const queryData = new Map<string, unknown>();
const queries: Array<{
  table: string;
  eq: ReturnType<typeof vi.fn>;
  in: ReturnType<typeof vi.fn>;
}> = [];

function makeQuery(table: string) {
  const result = { data: queryData.get(table) ?? [], error: null };
  const query = {
    eq: vi.fn(),
    in: vi.fn(),
    select: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
    maybeSingle: vi.fn(),
    then: (resolve: (value: typeof result) => unknown, reject?: (error: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const method of [
    query.eq,
    query.in,
    query.select,
    query.order,
    query.limit,
    query.maybeSingle,
  ])
    method.mockReturnValue(query);
  queries.push({ table, eq: query.eq, in: query.in });
  return query;
}

const run = (data: unknown) =>
  (getDocumentIdpTaxSuggestions as unknown as (args: unknown) => Promise<unknown>)({
    data,
    context: { supabase: { from: vi.fn((table: string) => makeQuery(table)) } },
  });

beforeEach(() => {
  vi.resetAllMocks();
  queryData.clear();
  queries.length = 0;
  vi.mocked(assertCompanyPermission).mockResolvedValue(undefined);
  vi.mocked(assertEntityAccess).mockResolvedValue(undefined);
  queryData.set("company_tax_settings", { jurisdiction_code: "GB" });
  queryData.set("tax_codes", [
    {
      id: "tax-code-1",
      code: "VAT20",
      name: "Standard VAT",
      treatment: "standard",
      applies_to: "purchases",
      is_recoverable: true,
      is_active: true,
      tax_rates: {
        rate_bps: 2000,
        effective_from: "2026-01-01",
        effective_to: null,
        is_active: true,
        jurisdiction_code: "GB",
      },
    },
  ]);
});

describe("tenant-scoped IDP tax code suggestions", () => {
  it("reads this company's jurisdiction and effective purchase tax codes", async () => {
    const result = (await run({
      companyId,
      documentDate: "2026-04-01",
      lines: [{ description: "Consulting", rateBps: 2000 }],
    })) as Array<{ status: string; candidates: Array<{ id: string }> }>;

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
    expect(result[0]).toMatchObject({ status: "suggested", candidates: [{ id: "tax-code-1" }] });
    expect(
      queries.find((query) => query.table === "company_tax_settings")?.eq.mock.calls,
    ).toContainEqual(["company_id", companyId]);
    const taxCodeQuery = queries.find((query) => query.table === "tax_codes")!;
    expect(taxCodeQuery.eq.mock.calls).toContainEqual(["company_id", companyId]);
    expect(taxCodeQuery.eq.mock.calls).toContainEqual(["tax_rates.company_id", companyId]);
    expect(taxCodeQuery.in.mock.calls).toContainEqual(["applies_to", ["purchases", "both"]]);
  });

  it("requires both visibility permissions before loading tax configuration", async () => {
    vi.mocked(assertCompanyPermission)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Forbidden"));
    const from = vi.fn((table: string) => makeQuery(table));
    await expect(
      (getDocumentIdpTaxSuggestions as unknown as (args: unknown) => Promise<unknown>)({
        data: {
          companyId,
          documentDate: "2026-04-01",
          lines: [{ description: "Paper", rateBps: 2000 }],
        },
        context: { supabase: { from } },
      }),
    ).rejects.toThrow("Forbidden");
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects impossible document dates before database access", async () => {
    const from = vi.fn((table: string) => makeQuery(table));
    await expect(
      (getDocumentIdpTaxSuggestions as unknown as (args: unknown) => Promise<unknown>)({
        data: {
          companyId,
          documentDate: "2026-02-30",
          lines: [{ description: "Paper", rateBps: 2000 }],
        },
        context: { supabase: { from } },
      }),
    ).rejects.toThrow("real YYYY-MM-DD");
    expect(from).not.toHaveBeenCalled();
  });
});
