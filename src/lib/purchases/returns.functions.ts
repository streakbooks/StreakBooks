import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import { assertOrderDate } from "@/lib/purchases/purchase-order";
import { workflowRpc } from "@/lib/workflows-rpc.server";

function text(value: unknown, label: string, max: number, min = 0): string {
  if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) {
    throw new Error(`${label} must be ${min ? `between ${min} and ` : "up to "}${max} characters`);
  }
  return value.trim();
}

function lines(input: Array<{ lineId: string; receiptId: string; quantity: number }>) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 200) {
    throw new Error("Add between 1 and 200 return lines");
  }
  const seen = new Set<string>();
  return input.map((line) => {
    const lineId = assertUuid(line.lineId, "order line");
    const receiptId = assertUuid(line.receiptId, "source receipt");
    const key = `${lineId}:${receiptId}`;
    if (seen.has(key)) throw new Error("Each order line and source receipt can appear once");
    seen.add(key);
    const quantity = Number(line.quantity);
    if (
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > 1e9 ||
      quantity !== Number(quantity.toFixed(6))
    ) {
      throw new Error("Enter a positive return quantity with up to six decimal places");
    }
    return { lineId, receiptId, quantity };
  });
}

export const createPurchaseOrderReturn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      orderId: string;
      requestId: string;
      returnDate: string;
      reference?: string;
      reason: string;
      lines: Array<{ lineId: string; receiptId: string; quantity: number }>;
    }) => ({
      companyId: assertUuid(input.companyId),
      orderId: assertUuid(input.orderId, "order"),
      requestId: assertUuid(input.requestId, "request"),
      returnDate: assertOrderDate(input.returnDate),
      reference: text(input.reference ?? "", "Return reference", 200),
      reason: text(input.reason, "Return reason", 2000, 3),
      lines: lines(input.lines),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.draft");
    return workflowRpc<{ id: string; status: string; version: number; returnId: string }>(
      context.supabase,
      "create_purchase_order_return",
      {
        _company: data.companyId,
        _order: data.orderId,
        _request: data.requestId,
        _date: data.returnDate,
        _reference: data.reference,
        _reason: data.reason,
        _lines: data.lines,
      },
    );
  });

export const reversePurchaseOrderReturn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      orderId: string;
      returnId: string;
      requestId: string;
      reason: string;
    }) => ({
      companyId: assertUuid(input.companyId),
      orderId: assertUuid(input.orderId, "order"),
      returnId: assertUuid(input.returnId, "return"),
      requestId: assertUuid(input.requestId, "request"),
      reason: text(input.reason, "Reversal reason", 2000, 3),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertCompanyPermission(context.supabase, data.companyId, "purchases.draft");
    return workflowRpc<{ id: string; status: string; version: number; returnId: string }>(
      context.supabase,
      "reverse_purchase_order_return",
      {
        _company: data.companyId,
        _order: data.orderId,
        _return: data.returnId,
        _request: data.requestId,
        _reason: data.reason,
      },
    );
  });
