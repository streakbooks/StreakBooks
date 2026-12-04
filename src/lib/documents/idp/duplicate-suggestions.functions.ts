import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import {
  findAccountingDuplicateSignals,
  normalizeSupplierName,
  type DuplicateCandidate,
} from "@/lib/documents/idp/duplicate-suggestions";

function safeText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .slice(0, max);
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

async function getExpenseClaimVisibility(
  supabase: Parameters<typeof assertCompanyPermission>[0],
  companyId: string,
): Promise<"company" | "personal" | null> {
  const companyPermissions = [
    "expenses.view",
    "expenses.approve",
    "expenses.audit",
    "expenses.admin",
  ] as const;
  for (const permission of companyPermissions) {
    const { data, error } = await supabase.rpc("has_company_permission", {
      _company_id: companyId,
      _permission: permission,
    });
    if (error) throw new Error(error.message);
    if (data) {
      await assertCompanyPermission(supabase, companyId, permission);
      return "company";
    }
  }
  const { data, error } = await supabase.rpc("has_company_permission", {
    _company_id: companyId,
    _permission: "expenses.submit",
  });
  if (error) throw new Error(error.message);
  if (!data) return null;
  await assertCompanyPermission(supabase, companyId, "expenses.submit");
  return "personal";
}

export const getDocumentIdpDuplicateSuggestions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      supplierName: string;
      reference?: string | null;
      date?: string | null;
      totalMinor?: number | null;
      currency?: string | null;
    }) => {
      const supplierName = safeText(input.supplierName, 160);
      const reference = safeText(input.reference, 120) || null;
      const date = safeText(input.date, 10) || null;
      const currency = safeText(input.currency, 3).toUpperCase() || null;
      const totalMinor = input.totalMinor == null ? null : Number(input.totalMinor);
      if (!supplierName) throw new Error("Supplier name is required for duplicate review.");
      if (date && !validDate(date)) throw new Error("Document date must use YYYY-MM-DD.");
      if (currency && !/^[A-Z]{3}$/.test(currency)) throw new Error("Currency code is invalid.");
      if (
        totalMinor != null &&
        (!Number.isSafeInteger(totalMinor) || totalMinor < 0 || totalMinor > 9_000_000_000_000)
      )
        throw new Error("Document total is outside the supported range.");
      return {
        companyId: assertUuid(input.companyId),
        supplierName,
        reference,
        date,
        totalMinor,
        currency,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await assertEntityAccess(context.supabase, data.companyId, "company", "manage");
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");

    const { data: contacts, error: contactsError } = await context.supabase
      .from("contacts" as never)
      .select("id, name" as never)
      .eq("company_id" as never, data.companyId as never)
      .in("kind" as never, ["supplier", "both"] as never)
      .eq("is_active" as never, true as never)
      .limit(500);
    if (contactsError) throw new Error(contactsError.message);
    const exactSuppliers = (
      (contacts ?? []) as unknown as Array<{ id: string; name: string }>
    ).filter(
      (contact) => normalizeSupplierName(contact.name) === normalizeSupplierName(data.supplierName),
    );
    // Never search bills/expenses by a weak or ambiguous contact match.
    const supplier = exactSuppliers.length === 1 ? exactSuppliers[0]! : null;

    const expenseClaimVisibility = await getExpenseClaimVisibility(
      context.supabase,
      data.companyId,
    );
    const [billsResult, expensesResult, expenseClaimLinesResult] = await Promise.all([
      supplier
        ? context.supabase
            .from("purchase_bills" as never)
            .select(
              "id, supplier_invoice_number, bill_date, total_minor, currency_code, status" as never,
            )
            .eq("company_id" as never, data.companyId as never)
            .eq("contact_id" as never, supplier.id as never)
            .neq("status" as never, "void" as never)
            .order("bill_date" as never, { ascending: false } as never)
            .limit(501)
        : Promise.resolve({ data: [], error: null }),
      supplier
        ? context.supabase
            .from("purchase_expenses" as never)
            .select("id, reference, expense_date, total_minor, currency_code, status" as never)
            .eq("company_id" as never, data.companyId as never)
            .eq("contact_id" as never, supplier.id as never)
            .neq("status" as never, "void" as never)
            .order("expense_date" as never, { ascending: false } as never)
            .limit(501)
        : Promise.resolve({ data: [], error: null }),
      expenseClaimVisibility
        ? context.supabase
            .from("expense_claim_lines" as never)
            .select(
              "id, claim_id, expense_date, merchant_name, receipt_number, gross_minor, currency_code, expense_claims!inner(id, approval_status)" as never,
            )
            .eq("company_id" as never, data.companyId as never)
            .eq("expense_claims.company_id" as never, data.companyId as never)
            .in(
              "expense_claims.approval_status" as never,
              ["draft", "submitted", "in_review", "approved", "returned"] as never,
            )
            .order("expense_date" as never, { ascending: false } as never)
            .limit(501)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (billsResult.error) throw new Error(billsResult.error.message);
    if (expensesResult.error) throw new Error(expensesResult.error.message);
    if (expenseClaimLinesResult.error) throw new Error(expenseClaimLinesResult.error.message);

    const billRows = (billsResult.data ?? []) as unknown as Array<{
      id: string;
      supplier_invoice_number: string | null;
      bill_date: string;
      total_minor: number;
      currency_code: string;
    }>;
    const expenseRows = (expensesResult.data ?? []) as unknown as Array<{
      id: string;
      reference: string | null;
      expense_date: string;
      total_minor: number;
      currency_code: string;
    }>;
    const expenseClaimRows = (expenseClaimLinesResult.data ?? []) as unknown as Array<{
      id: string;
      claim_id: string;
      expense_date: string;
      merchant_name: string | null;
      receipt_number: string | null;
      gross_minor: number;
      currency_code: string;
      expense_claims:
        | {
            id: string;
            approval_status: string;
          }
        | Array<{
            id: string;
            approval_status: string;
          }>;
    }>;
    const scanTruncated =
      billRows.length > 500 || expenseRows.length > 500 || expenseClaimRows.length > 500;
    const visibleClaimLines = expenseClaimRows.slice(0, 500).flatMap((line) => {
      const claim = Array.isArray(line.expense_claims)
        ? line.expense_claims[0]
        : line.expense_claims;
      const merchantName = safeText(line.merchant_name, 160);
      if (!claim || !merchantName) return [];
      return [
        {
          documentId: claim.id,
          matchKey: line.id,
          entityType: "expense_claim_line" as const,
          supplierId: null,
          supplierName: merchantName,
          reference: line.receipt_number,
          totalMinor: Number(line.gross_minor),
          currency: line.currency_code,
          date: line.expense_date,
        },
      ];
    });
    const records: DuplicateCandidate[] = [
      ...billRows.slice(0, 500).map((bill) => ({
        documentId: bill.id,
        entityType: "purchase_bill" as const,
        supplierId: supplier?.id ?? null,
        supplierName: supplier?.name ?? data.supplierName,
        reference: bill.supplier_invoice_number,
        totalMinor: Number(bill.total_minor),
        currency: bill.currency_code,
        date: bill.bill_date,
      })),
      ...expenseRows.slice(0, 500).map((expense) => ({
        documentId: expense.id,
        entityType: "purchase_expense" as const,
        supplierId: supplier?.id ?? null,
        supplierName: supplier?.name ?? data.supplierName,
        reference: expense.reference,
        totalMinor: Number(expense.total_minor),
        currency: expense.currency_code,
        date: expense.expense_date,
      })),
      ...visibleClaimLines,
    ];

    const matches = findAccountingDuplicateSignals(
      {
        supplierId: supplier?.id ?? null,
        supplierName: supplier?.name ?? data.supplierName,
        reference: data.reference,
        ...(data.totalMinor == null ? {} : { totalMinor: data.totalMinor }),
        ...(data.currency == null ? {} : { currency: data.currency }),
        ...(data.date == null ? {} : { date: data.date }),
      },
      records,
    );
    return {
      supplierMatched: Boolean(supplier),
      expenseClaimsChecked: expenseClaimVisibility !== null,
      scanTruncated,
      matches,
    };
  });
