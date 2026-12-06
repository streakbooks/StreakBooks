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
import { listPurchaseRfqs, managePurchaseRfq, savePurchaseRfq } from "./rfqs.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const rfqId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const supplierId = "44444444-4444-4444-8444-444444444444";
const accountId = "55555555-5555-4555-8555-555555555555";
const rpc = vi.fn();
const query = {
  select: vi.fn(),
  eq: vi.fn(),
  ilike: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
};
const from = vi.fn(() => query);
const run = (fn: unknown, data: unknown) =>
  (fn as (args: unknown) => Promise<unknown>)({
    data,
    context: { supabase: { rpc, from }, userId: supplierId },
  });

const input = {
  companyId,
  requestId,
  title: "Office equipment quotation",
  requestedOn: "2026-12-04",
  quoteDeadline: "2026-12-20",
  currencyCode: "gbp",
  lines: [
    {
      description: "Laptop stand",
      accountId,
      quantity: 2,
      unitPriceMinor: 0,
      discountMinor: 0,
      taxRateBps: 2000,
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  from.mockReturnValue(query);
  for (const method of ["select", "eq", "ilike", "order", "limit"] as const)
    query[method].mockReturnValue(query);
  query.limit.mockResolvedValue({ data: [], error: null });
  rpc.mockResolvedValue({ data: { id: rfqId, status: "draft", version: 1 }, error: null });
});

describe("purchase RFQ server functions", () => {
  it.each([listPurchaseRfqs, savePurchaseRfq, managePurchaseRfq])(
    "checks tenant permission before database access",
    async (fn) => {
      vi.mocked(assertCompanyPermission).mockRejectedValueOnce(new Error("Denied"));
      const data =
        fn === listPurchaseRfqs
          ? { companyId }
          : fn === savePurchaseRfq
            ? input
            : { companyId, id: rfqId, version: 1, action: "cancel" };
      await expect(run(fn, data)).rejects.toThrow("Denied");
      expect(from).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("normalizes RFQ currency and sends untrusted lines for server recalculation", async () => {
    await run(savePurchaseRfq, input);
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.draft",
    );
    expect(rpc).toHaveBeenCalledWith(
      "save_purchase_rfq",
      expect.objectContaining({
        _company: companyId,
        _payload: expect.objectContaining({ requestId, currencyCode: "GBP", lines: input.lines }),
      }),
    );
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("net_minor");
  });

  it.each([
    { requestedOn: "2026-02-30" },
    { quoteDeadline: "2026-12-03" },
    { requiredOn: "2026-12-03" },
    { currencyCode: "US" },
    { id: rfqId },
  ])("rejects invalid dates, currency, and stale edits before writes", async (extra) => {
    await expect(run(savePurchaseRfq, { ...input, ...extra })).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires version and draft permission to open invitations", async () => {
    await run(managePurchaseRfq, {
      companyId,
      id: rfqId,
      version: 1,
      action: "open",
      supplierIds: [supplierId],
    });
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.draft",
    );
    expect(rpc).toHaveBeenCalledWith(
      "manage_purchase_rfq",
      expect.objectContaining({ _action: "open", _payload: { supplierIds: [supplierId] } }),
    );
  });

  it("requires both draft and authorise permissions for PO award", async () => {
    await run(managePurchaseRfq, {
      companyId,
      id: rfqId,
      version: 1,
      action: "award",
      quoteId: requestId,
    });
    expect(assertCompanyPermission).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      companyId,
      "purchases.authorise",
    );
    expect(assertCompanyPermission).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      companyId,
      "purchases.draft",
    );
    expect(rpc).toHaveBeenCalledWith(
      "manage_purchase_rfq",
      expect.objectContaining({
        _action: "award",
        _payload: { supplierIds: [], quoteId: requestId },
      }),
    );
  });

  it("fails closed if the RFQ migration or RPC is not installed", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "missing RPC" } });
    await expect(run(savePurchaseRfq, input)).rejects.toThrow("RFQ migration must be applied");
  });
});
