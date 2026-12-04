import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import { advisePurchaseOrderMatches, matchSupplier } from "@/lib/documents/idp/engine";
import { loadThreeWayMatchingRequired } from "@/lib/purchases/po-three-way-match.load";

function safeText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .slice(0, max);
}

export const getDocumentIdpPurchaseOrderMatches = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      supplierName: string;
      currency: string;
      lines: Array<{
        description: string;
        quantity: number;
        unitPriceMinor: number;
        currency: string;
      }>;
    }) => {
      const supplierName = safeText(input.supplierName, 160);
      const currency =
        typeof input.currency === "string" ? input.currency.trim().toUpperCase() : "";
      if (!supplierName) throw new Error("Supplier name is required for purchase-order matching.");
      if (!/^[A-Z]{3}$/.test(currency))
        throw new Error("A verified currency is required for purchase-order matching.");
      if (!Array.isArray(input.lines) || input.lines.length > 50)
        throw new Error("Purchase-order matching supports up to 50 extracted lines.");
      const lines = input.lines.flatMap((line) => {
        if (!line || typeof line !== "object") return [];
        const description = safeText(line.description, 300);
        const quantity = Number(line.quantity);
        const unitPriceMinor = Number(line.unitPriceMinor);
        const lineCurrency = typeof line.currency === "string" ? line.currency.toUpperCase() : "";
        if (
          !description ||
          !Number.isFinite(quantity) ||
          quantity <= 0 ||
          quantity > 1_000_000 ||
          quantity !== Number(quantity.toFixed(6)) ||
          !Number.isSafeInteger(unitPriceMinor) ||
          unitPriceMinor < 0 ||
          lineCurrency !== currency
        )
          return [];
        return [{ key: description, quantity, unitPriceMinor, currency }];
      });
      return {
        companyId: assertUuid(input.companyId),
        supplierName,
        currency,
        lines,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await assertEntityAccess(context.supabase, data.companyId, "company", "manage");
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
    if (!data.lines.length) return [];

    const threeWayRequired = await loadThreeWayMatchingRequired(context.supabase, data.companyId);
    const { data: rows, error } = await context.supabase
      .from("purchase_orders" as never)
      .select(
        "id, order_number, order_date, currency_code, status, approval_state, total_minor, contacts(name, kind, is_active), purchase_order_lines(description, quantity, quantity_received, quantity_billed, unit_price_minor)" as never,
      )
      .eq("company_id" as never, data.companyId as never)
      .eq("purchase_order_lines.company_id" as never, data.companyId as never)
      .in("status" as never, ["sent", "partially_received"] as never)
      .eq("approval_state" as never, "approved" as never)
      .order("order_date" as never, { ascending: false } as never)
      .limit(100);
    if (error) throw new Error(`Could not verify purchase-order evidence: ${error.message}`);

    type OrderRow = {
      id: string;
      order_number: string | null;
      order_date: string;
      currency_code: string;
      status: string;
      total_minor: number;
      contacts: { name: string; kind: string; is_active: boolean } | null;
      purchase_order_lines: Array<{
        description: string;
        quantity: number;
        quantity_received: number;
        quantity_billed: number;
        unit_price_minor: number;
      }>;
    };
    const parsed = ((rows ?? []) as unknown as OrderRow[]).flatMap((row) => {
      const supplier = row.contacts;
      if (
        !supplier?.is_active ||
        (supplier.kind !== "supplier" && supplier.kind !== "both") ||
        row.currency_code.trim() !== data.currency
      )
        return [];
      const supplierMatch = matchSupplier(data.supplierName, [
        { supplierId: row.id, displayName: supplier.name, aliases: [] },
      ])[0];
      const supplierConfidence = supplierMatch?.confidence ?? 0;
      if (supplierConfidence < 0.55) return [];
      return [
        {
          id: row.id,
          orderNumber: row.order_number,
          supplierName: supplier.name,
          currency: row.currency_code.trim(),
          totalMinor: Number(row.total_minor),
          orderDate: row.order_date,
          status: row.status,
          supplierConfidence,
          lines: row.purchase_order_lines.map((line) => ({
            description: line.description,
            quantity: Number(line.quantity),
            quantityReceived: Number(line.quantity_received),
            quantityBilled: Number(line.quantity_billed),
            unitPriceMinor: Number(line.unit_price_minor),
          })),
        },
      ];
    });
    const receiptQuantitiesAvailable = parsed.every((order) =>
      order.lines.every((line) => Number.isFinite(line.quantityReceived)),
    );
    return advisePurchaseOrderMatches({
      supplierName: data.supplierName,
      currency: data.currency,
      invoice: data.lines,
      threeWayRequired,
      receiptQuantitiesAvailable,
      orders: parsed,
    }).map((match) => ({
      orderId: match.order.id,
      orderNumber: match.order.orderNumber,
      supplierName: match.order.supplierName,
      currency: match.order.currency,
      totalMinor: match.order.totalMinor,
      orderDate: match.order.orderDate,
      status: match.order.status,
      supplierConfidence: match.supplierConfidence,
      mode: match.mode,
      matchStatus: match.status,
      matchedLines: match.matchedLines,
      invoiceLines: match.invoiceLines,
      exceptions: match.exceptions,
    }));
  });
