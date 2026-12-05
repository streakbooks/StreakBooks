import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertCompanyPermission } from "@/lib/assert-company-access";
import { assertUuid } from "@/lib/company-validation";
import {
  calculateSupplierPerformance,
  type SupplierPerformanceLine,
  type SupplierPerformanceReceipt,
  type SupplierPerformanceRow,
  type SupplierPerformanceSupplier,
} from "./supplier-performance";

type PageResult<T> = { data: T[] | null; error: { message: string } | null };
const pageSize = 1000;
const maxPages = 20;

async function readAllPages<T>(readPage: (from: number, to: number) => Promise<PageResult<T>>) {
  const rows: T[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const result = await readPage(page * pageSize, (page + 1) * pageSize - 1);
    if (result.error) throw new Error(result.error.message);
    const pageRows = result.data ?? [];
    rows.push(...pageRows);
    if (pageRows.length < pageSize) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

function dateWindow() {
  const today = new Date();
  const asOfDate = new Date(today.getTime() - today.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
  const from = new Date(`${asOfDate}T00:00:00Z`);
  from.setUTCFullYear(from.getUTCFullYear() - 1);
  return { asOfDate, fromDate: from.toISOString().slice(0, 10) };
}

export const getSupplierPerformance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({ companyId: assertUuid(input.companyId) }))
  .handler(
    async ({
      data,
      context,
    }): Promise<{
      rows: SupplierPerformanceRow[];
      fromDate: string;
      asOfDate: string;
      truncated: boolean;
    }> => {
      await assertCompanyPermission(context.supabase, data.companyId, "purchases.view");
      const { fromDate, asOfDate } = dateWindow();
      const orders = await readAllPages<{
        id: string;
        contact_id: string;
        order_date: string;
        expected_delivery_date: string | null;
      }>(async (from, to) => {
        const result = await context.supabase
          .from("purchase_orders" as never)
          .select("id,contact_id,order_date,expected_delivery_date")
          .eq("company_id", data.companyId)
          .in("status", ["sent", "partially_received", "billed"])
          .gte("order_date", fromDate)
          .lte("order_date", asOfDate)
          .order("order_date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to);
        return {
          data: result.data as unknown as Array<{
            id: string;
            contact_id: string;
            order_date: string;
            expected_delivery_date: string | null;
          }> | null,
          error: result.error,
        };
      });
      if (!orders.rows.length) {
        return { rows: [], fromDate, asOfDate, truncated: orders.truncated };
      }
      const orderIds = [...new Set(orders.rows.map((order) => order.id))];
      const supplierIds = [...new Set(orders.rows.map((order) => order.contact_id))];
      const [lineRows, receiptRows, supplierRows] = await Promise.all([
        readAllPages<SupplierPerformanceLine>(async (from, to) => {
          const result = await context.supabase
            .from("purchase_order_lines" as never)
            .select("id,order_id,quantity,quantity_received")
            .eq("company_id", data.companyId)
            .in("order_id", orderIds)
            .order("id", { ascending: true })
            .range(from, to);
          return {
            data:
              (
                result.data as unknown as Array<{
                  order_id: string;
                  quantity: number | string;
                  quantity_received: number | string;
                }> | null
              )?.map((line) => ({
                orderId: line.order_id,
                orderedQuantity: Number(line.quantity),
                receivedQuantity: Number(line.quantity_received),
              })) ?? null,
            error: result.error,
          };
        }),
        readAllPages<SupplierPerformanceReceipt>(async (from, to) => {
          const result = await context.supabase
            .from("purchase_order_receipts" as never)
            .select("id,order_id,receipt_date,reversed_at")
            .eq("company_id", data.companyId)
            .in("order_id", orderIds)
            .order("id", { ascending: true })
            .range(from, to);
          return {
            data:
              (
                result.data as unknown as Array<{
                  order_id: string;
                  receipt_date: string;
                  reversed_at: string | null;
                }> | null
              )?.map((receipt) => ({
                orderId: receipt.order_id,
                receiptDate: receipt.receipt_date,
                reversedAt: receipt.reversed_at,
              })) ?? null,
            error: result.error,
          };
        }),
        readAllPages<SupplierPerformanceSupplier>(async (from, to) => {
          const result = await context.supabase
            .from("contacts" as never)
            .select("id,name")
            .eq("company_id", data.companyId)
            .in("id", supplierIds)
            .in("kind", ["supplier", "both"])
            .order("id", { ascending: true })
            .range(from, to);
          return {
            data: result.data as unknown as SupplierPerformanceSupplier[] | null,
            error: result.error,
          };
        }),
      ]);

      const rows = calculateSupplierPerformance({
        orders: orders.rows.map((order) => ({
          id: order.id,
          supplierId: order.contact_id,
          orderDate: order.order_date,
          expectedDeliveryDate: order.expected_delivery_date,
        })),
        lines: lineRows.rows,
        receipts: receiptRows.rows,
        suppliers: supplierRows.rows,
        asOfDate,
      });
      return {
        rows,
        fromDate,
        asOfDate,
        truncated:
          orders.truncated || lineRows.truncated || receiptRows.truncated || supplierRows.truncated,
      };
    },
  );
