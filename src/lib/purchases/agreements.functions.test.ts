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
import { managePurchaseAgreement, savePurchaseAgreement } from "./agreements.functions";

const companyId = "11111111-1111-4111-8111-111111111111";
const agreementId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const supplierId = "44444444-4444-4444-8444-444444444444";
const accountId = "55555555-5555-4555-8555-555555555555";
const rpc = vi.fn();
const run = async (fn: unknown, data: unknown) =>
  await (fn as (args: unknown) => Promise<unknown>)({ data, context: { supabase: { rpc } } });
const blanket = {
  companyId,
  requestId,
  title: "Office equipment pricing",
  agreementType: "blanket",
  supplierId,
  currencyCode: "gbp",
  validFrom: "2026-12-01",
  validUntil: "2027-11-30",
  terms: "Net 30",
  lines: [
    {
      description: "Laptop stand",
      accountId,
      quantity: 10,
      unitPriceMinor: 5000,
      taxRateBps: 2000,
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  rpc.mockResolvedValue({ data: { id: agreementId, status: "draft", version: 1 }, error: null });
});

describe("purchase agreement server functions", () => {
  it("requires purchase draft permission and normalizes a blanket agreement", async () => {
    await run(savePurchaseAgreement, blanket);
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.draft",
    );
    expect(rpc).toHaveBeenCalledWith(
      "save_purchase_agreement",
      expect.objectContaining({
        _company: companyId,
        _payload: expect.objectContaining({
          agreementType: "blanket",
          currencyCode: "GBP",
          supplierId,
        }),
      }),
    );
  });

  it("allows reusable templates without binding them to a supplier", async () => {
    const { supplierId: _supplierId, ...template } = blanket;
    await run(savePurchaseAgreement, { ...template, agreementType: "template" });
    expect(rpc).toHaveBeenCalledWith(
      "save_purchase_agreement",
      expect.objectContaining({
        _payload: expect.objectContaining({ agreementType: "template", supplierId: null }),
      }),
    );
  });

  it.each([
    { validUntil: "2026-11-30" },
    { currencyCode: "US" },
    { supplierId: undefined },
    { lines: [] },
  ])("rejects invalid agreement data before writing", async (extra) => {
    await expect(run(savePurchaseAgreement, { ...blanket, ...extra })).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires authorisation to activate and draft permission to release", async () => {
    await run(managePurchaseAgreement, {
      companyId,
      id: agreementId,
      version: 1,
      action: "activate",
    });
    expect(assertCompanyPermission).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      companyId,
      "purchases.authorise",
    );
    vi.mocked(assertCompanyPermission).mockClear();
    await run(managePurchaseAgreement, {
      companyId,
      id: agreementId,
      version: 1,
      action: "release",
      requestId,
      lines: [{ lineIndex: 0, quantity: 2 }],
    });
    expect(assertCompanyPermission).toHaveBeenCalledWith(
      expect.anything(),
      companyId,
      "purchases.draft",
    );
    expect(rpc).toHaveBeenLastCalledWith(
      "manage_purchase_agreement",
      expect.objectContaining({
        _action: "release",
        _payload: expect.objectContaining({ requestId, lines: [{ lineIndex: 0, quantity: 2 }] }),
      }),
    );
  });

  it("rejects duplicate or invalid release quantities before writing", async () => {
    const common = { companyId, id: agreementId, version: 1, action: "release", requestId };
    await expect(
      run(managePurchaseAgreement, {
        ...common,
        lines: [
          { lineIndex: 0, quantity: 1 },
          { lineIndex: 0, quantity: 1 },
        ],
      }),
    ).rejects.toThrow("only once");
    await expect(
      run(managePurchaseAgreement, { ...common, lines: [{ lineIndex: -1, quantity: 1 }] }),
    ).rejects.toThrow("valid release");
    expect(rpc).not.toHaveBeenCalled();
  });
});
