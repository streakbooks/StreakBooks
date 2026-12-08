import { describe, it, expect, vi } from "vitest";
import { seedSupplierPayment } from "./seed-supplier-payment";

function fixture(legacy: string | null = null, linked: string | null = null, replayed = false) {
  const rows: Record<string, unknown> = {
    journals: legacy ? { id: legacy } : null,
    supplier_payments: linked ? { posted_journal_id: linked } : null,
    purchase_bills: { id: "bill" },
  };
  const rpc = vi.fn(async (_name: string, _args: unknown) => {
    rows["supplier_payments"] = { posted_journal_id: "journal" };
    return { data: { journal_id: "journal", replayed }, error: null };
  });
  const from = (name: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: rows[name], error: null }),
      single: async () => ({ data: rows[name], error: null }),
    };
    return query;
  };
  const run = () => seedSupplierPayment({ rpc, from } as never, "company", "supplier", "bank");
  return { rpc, run, rows };
}
describe("demo supplier payment replay", () => {
  it("seeds twice using a single payment posting and allocation", async () => {
    const { run, rpc } = fixture();
    expect(await run()).toBe(true);
    expect(await run()).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("record_supplier_payment", {
      payload: expect.objectContaining({
        company_id: "company",
        contact_id: "supplier",
        bank_account_id: "bank",
        payment_date: "2026-06-05",
        idempotency_key: "demo:pay-2001:company",
        amount_minor: 480000,
        allocations: [{ bill_id: "bill", amount_minor: 480000 }],
      }),
    });
  });
  it("does not count an RPC replay as a new document or journal", async () => {
    expect(await fixture(null, null, true).run()).toBe(false);
  });
  it("preserves a linked legacy payment", async () => {
    const { run, rpc } = fixture("legacy", "legacy");
    expect(await run()).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([null, "wrong"])(
    "blocks orphaned or conflicting legacy journal links (%s)",
    async (linked) => {
      const { run, rpc } = fixture("legacy", linked);
      await expect(run()).rejects.toThrow("Reconcile");
      expect(rpc).not.toHaveBeenCalled();
    },
  );
  it("blocks a payment with a missing journal", async () => {
    const { run, rpc, rows } = fixture();
    rows["supplier_payments"] = { posted_journal_id: null };
    await expect(run()).rejects.toThrow("Reconcile");
    expect(rpc).not.toHaveBeenCalled();
  });
});
