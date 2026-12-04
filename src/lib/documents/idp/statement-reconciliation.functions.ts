import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import { matchSupplier, reconcileSupplierStatement } from "@/lib/documents/idp/engine";

function safeText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .slice(0, max);
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

type StatementEntryKind = "bill" | "credit_note" | "payment" | "unknown";

function classifyStatementEntry(description: string): StatementEntryKind {
  if (/\bcredit\s*(?:note|memo)\b/i.test(description)) return "credit_note";
  if (/\b(payment|remittance|bank transfer|direct debit)\b/i.test(description)) return "payment";
  if (/\b(invoice|bill)\b/i.test(description)) return "bill";
  return "unknown";
}

export const getDocumentIdpSupplierStatementReconciliation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      supplierName: string;
      currency: string;
      lines: Array<{
        date: string;
        description: string;
        reference?: string | null;
        totalMinor: number;
        currency: string;
      }>;
    }) => {
      const supplierName = safeText(input.supplierName, 160);
      const currency = safeText(input.currency, 3).toUpperCase();
      if (!supplierName) throw new Error("Supplier name is required for statement review.");
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Statement currency is invalid.");
      if (!Array.isArray(input.lines) || input.lines.length > 100)
        throw new Error("Statement review supports up to 100 extracted rows.");
      const lines = input.lines.map((line) => {
        const date = safeText(line?.date, 10);
        const description = safeText(line?.description, 300);
        const reference = safeText(line?.reference, 120) || undefined;
        const totalMinor = Number(line?.totalMinor);
        const lineCurrency = safeText(line?.currency, 3).toUpperCase();
        if (
          !validDate(date) ||
          !description ||
          !Number.isSafeInteger(totalMinor) ||
          totalMinor < 0 ||
          totalMinor > 9_000_000_000_000 ||
          lineCurrency !== currency
        )
          throw new Error(
            "Statement rows must contain a valid date, description, amount, and matching currency.",
          );
        return {
          date,
          description,
          ...(reference ? { reference } : {}),
          totalMinor,
          currency,
          entryKind: classifyStatementEntry(description),
        };
      });
      return { companyId: assertUuid(input.companyId), supplierName, currency, lines };
    },
  )
  .handler(async ({ data, context }) => {
    await assertEntityAccess(context.supabase, data.companyId, "company", "manage");
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
    if (!data.lines.length)
      return { supplierMatched: false, scanTruncated: false, lines: [], notOnStatement: [] };

    const { data: contacts, error: contactsError } = await context.supabase
      .from("contacts" as never)
      .select("id, name, kind, is_active" as never)
      .eq("company_id" as never, data.companyId as never)
      .in("kind" as never, ["supplier", "both"] as never)
      .eq("is_active" as never, true as never)
      .limit(501);
    if (contactsError)
      throw new Error(`Could not verify supplier identity: ${contactsError.message}`);
    const profiles = (
      (contacts ?? []) as unknown as Array<{
        id: string;
        name: string;
        kind: string;
        is_active: boolean;
      }>
    ).filter(
      (contact) => contact.is_active && (contact.kind === "supplier" || contact.kind === "both"),
    );
    if (profiles.length > 500) {
      return { supplierMatched: false, scanTruncated: true, lines: [], notOnStatement: [] };
    }
    const supplierMatches = matchSupplier(
      data.supplierName,
      profiles.map((profile) => ({
        supplierId: profile.id,
        displayName: profile.name,
        aliases: [],
      })),
    );
    const supplierId = supplierMatches[0]?.profile.supplierId;
    const strongSupplierIds = new Set(
      supplierMatches
        .filter((match) => match.confidence >= 0.95)
        .map((match) => match.profile.supplierId),
    );
    const uniqueStrongMatch = Boolean(
      supplierId && supplierMatches[0]!.confidence >= 0.95 && strongSupplierIds.size === 1,
    );
    if (!supplierId || !uniqueStrongMatch)
      return {
        supplierMatched: false,
        scanTruncated: false,
        lines: [],
        notOnStatement: [],
      };

    const { data: bills, error: billsError } = await context.supabase
      .from("purchase_bills" as never)
      .select("id, supplier_invoice_number, bill_date, total_minor, currency_code, status" as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("contact_id" as never, supplierId as never)
      .eq("currency_code" as never, data.currency as never)
      .in("status" as never, ["authorised", "partly_paid", "paid"] as never)
      .order("bill_date" as never, { ascending: false } as never)
      .limit(501);
    if (billsError) throw new Error(`Could not verify supplier bills: ${billsError.message}`);

    const { data: credits, error: creditsError } = await context.supabase
      .from("purchase_credit_notes" as never)
      .select("id, credit_number, credit_date, total_minor, currency_code, status" as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("contact_id" as never, supplierId as never)
      .eq("currency_code" as never, data.currency as never)
      .in("status" as never, ["authorised", "partly_paid", "paid"] as never)
      .order("credit_date" as never, { ascending: false } as never)
      .limit(501);
    if (creditsError)
      throw new Error(`Could not verify supplier credit notes: ${creditsError.message}`);

    const { data: payments, error: paymentsError } = await context.supabase
      .from("supplier_payments" as never)
      .select("id, reference, payment_date, amount_minor, currency_code, status" as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("contact_id" as never, supplierId as never)
      .eq("currency_code" as never, data.currency as never)
      .eq("status" as never, "paid" as never)
      .order("payment_date" as never, { ascending: false } as never)
      .limit(501);
    if (paymentsError)
      throw new Error(`Could not verify supplier payments: ${paymentsError.message}`);

    const billRows = (bills ?? []) as unknown as Array<{
      id: string;
      supplier_invoice_number: string | null;
      bill_date: string;
      total_minor: number;
      currency_code: string;
      status: string;
    }>;
    const creditRows = (credits ?? []) as unknown as Array<{
      id: string;
      credit_number: string | null;
      credit_date: string;
      total_minor: number;
      currency_code: string;
      status: string;
    }>;
    const paymentRows = (payments ?? []) as unknown as Array<{
      id: string;
      reference: string | null;
      payment_date: string;
      amount_minor: number;
      currency_code: string;
      status: string;
    }>;
    const records = [
      ...billRows.slice(0, 500).map((bill) => ({
        id: bill.id,
        entryKind: "bill" as const,
        supplierId,
        ...(bill.supplier_invoice_number ? { reference: bill.supplier_invoice_number } : {}),
        date: bill.bill_date,
        totalMinor: Number(bill.total_minor),
        currency: bill.currency_code.trim(),
        status: bill.status,
      })),
      ...creditRows.slice(0, 500).map((credit) => ({
        id: credit.id,
        entryKind: "credit_note" as const,
        supplierId,
        ...(credit.credit_number ? { reference: credit.credit_number } : {}),
        date: credit.credit_date,
        totalMinor: Number(credit.total_minor),
        currency: credit.currency_code.trim(),
        status: credit.status,
      })),
      ...paymentRows.slice(0, 500).map((payment) => ({
        id: payment.id,
        entryKind: "payment" as const,
        supplierId,
        ...(payment.reference ? { reference: payment.reference } : {}),
        date: payment.payment_date,
        totalMinor: Number(payment.amount_minor),
        currency: payment.currency_code.trim(),
        status: payment.status,
      })),
    ];
    const reconciliation = reconcileSupplierStatement<
      (typeof data.lines)[number] & { supplierId: string },
      (typeof records)[number]
    >({
      supplierId,
      statement: data.lines.map((line) => ({ ...line, supplierId })),
      payables: records,
    });
    return {
      supplierMatched: true,
      scanTruncated: billRows.length > 500 || creditRows.length > 500 || paymentRows.length > 500,
      lines: reconciliation.lines.map((line) => ({
        status: line.status,
        confidence: line.confidence,
        statement: {
          date: line.statement.date,
          description: line.statement.description,
          reference: line.statement.reference ?? null,
          totalMinor: line.statement.totalMinor,
          currency: line.statement.currency,
        },
        record: line.payable
          ? {
              id: line.payable.id,
              entryKind: line.payable.entryKind,
              reference: line.payable.reference ?? null,
              date: line.payable.date,
              totalMinor: line.payable.totalMinor,
              currency: line.payable.currency,
              status: line.payable.status,
            }
          : null,
      })),
      notOnStatement: reconciliation.notOnStatement.map((bill) => ({
        id: bill.id,
        entryKind: bill.entryKind,
        reference: bill.reference ?? null,
        date: bill.date,
        totalMinor: bill.totalMinor,
        currency: bill.currency,
        status: bill.status,
      })),
    };
  });
