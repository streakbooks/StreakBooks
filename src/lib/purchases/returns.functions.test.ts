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
        return (args: { data: unknown; context: unknown }) =>
          fn({ ...args, data: validate(args.data) });
      },
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/assert-company-access", () => ({ assertCompanyPermission: vi.fn() }));

import { assertCompanyPermission } from "@/lib/assert-company-access";
import { createPurchaseOrderReturn, reversePurchaseOrderReturn } from "./returns.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const orderId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const receiptId = "44444444-4444-4444-8444-444444444444";
const lineId = "55555555-5555-4555-8555-555555555555";
const returnId = "66666666-6666-4666-8666-666666666666";
const rpc = vi.fn();
const run = async (fn: unknown, data: unknown) =>
  await (fn as (args: unknown) => Promise<unknown>)({ data, context: { supabase: { rpc } } });

const input = {
  companyId,
  orderId,
  requestId,
  returnDate: "2026-12-04",
  reference: "RTN-12",
  reason: "Damaged before acceptance",
  lines: [{ lineId, receiptId, quantity: 1.25 }],
};

beforeEach(() => {
  vi.resetAllMocks();
  rpc.mockResolvedValue({
    data: { id: orderId, status: "partially_received", version: 2, returnId },
    error: null,
  });
});

describe("purchase order return server functions", () => {
  it("requires draft permission and calls the atomic return RPC", async () => {
    await run(createPurchaseOrderReturn, input);
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.draft",
    );
    expect(rpc).toHaveBeenCalledWith("create_purchase_order_return", {
      _company: companyId,
      _order: orderId,
      _request: requestId,
      _date: input.returnDate,
      _reference: input.reference,
      _reason: input.reason,
      _lines: input.lines,
    });
  });

  it.each([
    { returnDate: "2026-02-30" },
    { reason: "no" },
    { reference: "x".repeat(201) },
    { lines: [] },
    { lines: [{ lineId, receiptId, quantity: 0 }] },
    {
      lines: [
        { lineId, receiptId, quantity: 1 },
        { lineId, receiptId, quantity: 2 },
      ],
    },
  ])("rejects invalid return input before calling the database", async (extra) => {
    await expect(run(createPurchaseOrderReturn, { ...input, ...extra })).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("records a reasoned reversal with a distinct request", async () => {
    await run(reversePurchaseOrderReturn, {
      companyId,
      orderId,
      returnId,
      requestId,
      reason: "Supplier confirmed replacement shipment",
    });
    expect(rpc).toHaveBeenCalledWith("reverse_purchase_order_return", {
      _company: companyId,
      _order: orderId,
      _return: returnId,
      _request: requestId,
      _reason: "Supplier confirmed replacement shipment",
    });
  });
});
