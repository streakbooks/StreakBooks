import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { DEMO_CURRENCY, DEMO_JOURNAL_SPECS } from "./demo-dataset";

/** Called after the parent seeder has verified the demo company. */
export async function seedSupplierPayment(
  supabase: SupabaseClient<Database>,
  companyId: string,
  office: string,
  bankGl: string,
): Promise<boolean> {
  const spec = DEMO_JOURNAL_SPECS.find((item) => item.key === "demo:pay-2001");
  if (!spec) throw new Error("Missing supplier payment journal specification");
  // Older seeds created the journal and payment separately. Never post a
  // replacement for a legacy journal, even when its document is missing.
  const key = `${spec.key}:${companyId}`;
  const { data: legacy, error: lookupError } = await supabase
    .from("journals" as never)
    .select("id" as never)
    .eq("company_id" as never, companyId as never)
    .eq("idempotency_key" as never, key as never)
    .maybeSingle();
  if (lookupError) throw new Error(lookupError.message);
  const { data: prior, error: paymentError } = await supabase
    .from("supplier_payments" as never)
    .select("posted_journal_id" as never)
    .eq("company_id" as never, companyId as never)
    .eq("reference" as never, "SPAY-2001" as never)
    .maybeSingle();
  if (paymentError) throw new Error(paymentError.message);
  if (legacy || prior) {
    const linked = (prior as { posted_journal_id: string | null } | null)?.posted_journal_id;
    if (!linked || (legacy && linked !== (legacy as { id: string }).id))
      throw new Error("Reconcile the existing SPAY-2001 journal before reseeding.");
    return false;
  }
  const { data: bill, error: billError } = await supabase
    .from("purchase_bills" as never)
    .select("id" as never)
    .eq("company_id" as never, companyId as never)
    .eq("bill_number" as never, "BILL-2001" as never)
    .single();
  if (billError || !bill) throw new Error(billError?.message ?? "Missing BILL-2001");
  const amount = Number(spec.lines.reduce((sum, line) => sum + line.debit, 0n));
  const { data: posted, error } = await supabase.rpc(
    "record_supplier_payment" as never,
    {
      payload: {
        company_id: companyId,
        contact_id: office,
        payment_date: spec.date,
        bank_account_id: bankGl,
        currency_code: DEMO_CURRENCY,
        amount_minor: amount,
        reference: "SPAY-2001",
        memo: spec.memo,
        idempotency_key: key,
        allocations: [{ bill_id: (bill as { id: string }).id, amount_minor: amount }],
      },
    } as never,
  );
  if (error || !(posted as { journal_id?: string } | null)?.journal_id)
    throw new Error(error?.message ?? "Supplier payment journal missing");

  return !(posted as { replayed?: boolean }).replayed;
}
