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

import { assertCompanyPermission } from "@/lib/assert-company-access";
import { getSupplierPerformance } from "./supplier-performance.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const tenantFilters: Array<{ table: string; column: string; value: unknown }> = [];
const tableRows: Record<string, unknown[]> = {
  purchase_orders: [
    {
      id: "po-1",
      contact_id: "supplier-1",
      order_date: "2026-11-01",
      expected_delivery_date: "2026-11-10",
    },
  ],
  purchase_order_lines: [{ id: "line-1", order_id: "po-1", quantity: 4, quantity_received: 2 }],
  purchase_order_receipts: [],
  contacts: [{ id: "supplier-1", name: "Acme" }],
};
const from = vi.fn((table: string) => {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: unknown) => {
      if (column === "company_id") tenantFilters.push({ table, column, value });
      return query;
    }),
    in: vi.fn(() => query),
    gte: vi.fn(() => query),
    lte: vi.fn(() => query),
    order: vi.fn(() => query),
    range: vi.fn(async () => ({ data: tableRows[table] ?? [], error: null })),
  };
  return query;
});

const run = (data: unknown) =>
  (getSupplierPerformance as unknown as (args: unknown) => Promise<unknown>)({
    data,
    context: { supabase: { from } },
  });

beforeEach(() => {
  vi.resetAllMocks();
  tenantFilters.length = 0;
});

describe("getSupplierPerformance", () => {
  it("checks purchases.view before reading company data", async () => {
    vi.mocked(assertCompanyPermission).mockRejectedValueOnce(new Error("Denied"));

    await expect(run({ companyId })).rejects.toThrow("Denied");
    expect(from).not.toHaveBeenCalled();
  });

  it("scopes every source query to the authorised company", async () => {
    const result = (await run({ companyId })) as { rows: unknown[]; truncated: boolean };

    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.view",
    );
    expect(result).toMatchObject({
      truncated: false,
      rows: [
        {
          supplierId: "supplier-1",
          supplierName: "Acme",
          orderCount: 1,
          fillRatePercent: 50,
        },
      ],
    });
    expect(tenantFilters).toHaveLength(4);
    expect(tenantFilters.every((filter) => filter.value === companyId)).toBe(true);
  });
});
