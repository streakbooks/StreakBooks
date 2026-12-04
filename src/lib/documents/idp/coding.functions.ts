import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import { suggestSupplierAccounts } from "@/lib/documents/idp/engine";

function safeText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .slice(0, max);
}

export const getDocumentIdpAccountSuggestions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; supplierName: string; descriptions: string[] }) => {
    const supplierName = safeText(input.supplierName, 160);
    if (!supplierName) throw new Error("Supplier name is required for account suggestions.");
    if (!Array.isArray(input.descriptions) || input.descriptions.length > 50)
      throw new Error("Account suggestions support up to 50 invoice lines.");
    const descriptions = input.descriptions.map((value) => safeText(value, 300)).filter(Boolean);
    return { companyId: assertUuid(input.companyId), supplierName, descriptions };
  })
  .handler(async ({ data, context }) => {
    await assertEntityAccess(context.supabase, data.companyId, "company", "manage");
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
    await assertCompanyPermission(context.supabase, data.companyId, "accounting.view");
    if (!data.descriptions.length) return { supplier: null, lines: [] };

    const [supplierResult, accountResult] = await Promise.all([
      context.supabase
        .from("contacts" as never)
        .select("id, name" as never)
        .eq("company_id" as never, data.companyId as never)
        .in("kind" as never, ["supplier", "both"] as never)
        .eq("is_active" as never, true as never)
        .order("name" as never)
        .limit(500),
      context.supabase
        .from("accounts" as never)
        .select("id, code, name, account_type" as never)
        .eq("company_id" as never, data.companyId as never)
        .eq("is_active" as never, true as never)
        .eq("is_postable" as never, true as never)
        .eq("is_control" as never, false as never)
        .in("account_type" as never, ["expense", "asset"] as never)
        .order("code" as never),
    ]);
    if (supplierResult.error) throw new Error(supplierResult.error.message);
    if (accountResult.error) throw new Error(accountResult.error.message);

    type SupplierRow = { id: string; name: string };
    type AccountRow = { id: string; code: string; name: string };
    const suppliers = (supplierResult.data ?? []) as unknown as SupplierRow[];
    const accounts = (accountResult.data ?? []) as unknown as AccountRow[];
    const supplierProfiles = suppliers.map((supplier) => ({
      supplierId: supplier.id,
      displayName: supplier.name,
    }));
    const bestSupplier = suggestSupplierAccounts({
      supplierName: data.supplierName,
      suppliers: supplierProfiles,
      glHistory: [],
      descriptions: [],
      accounts: [],
    }).supplier;
    if (!bestSupplier)
      return {
        supplier: null,
        lines: data.descriptions.map((description) => ({ description, candidates: [] })),
      };

    const { data: bills, error: billsError } = await context.supabase
      .from("purchase_bills" as never)
      .select("id, bill_date, purchase_bill_lines(description, account_id)" as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("contact_id" as never, bestSupplier.supplierId as never)
      .eq("purchase_bill_lines.company_id" as never, data.companyId as never)
      .in("status" as never, ["authorised", "partly_paid", "paid"] as never)
      .not("posted_journal_id" as never, "is" as never, null as never)
      .order("bill_date" as never, { ascending: false } as never)
      .limit(100);
    if (billsError) throw new Error(billsError.message);

    type BillRow = {
      purchase_bill_lines: Array<{ description: string; account_id: string }>;
    };
    const history = ((bills ?? []) as unknown as BillRow[]).flatMap((bill) =>
      bill.purchase_bill_lines.map((line) => ({
        supplierId: bestSupplier.supplierId,
        accountId: line.account_id,
        description: line.description,
      })),
    );
    if (!history.length)
      return {
        supplier: bestSupplier,
        lines: data.descriptions.map((description) => ({ description, candidates: [] })),
      };

    const ranked = suggestSupplierAccounts({
      supplierName: data.supplierName,
      suppliers: supplierProfiles,
      glHistory: history,
      descriptions: data.descriptions,
      accounts: accounts.map((account) => ({
        id: account.id,
        label: `${account.code} · ${account.name}`,
      })),
    });
    return ranked;
  });
