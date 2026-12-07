import type { PurchaseOrderDetail } from "../../src/lib/purchases/purchase-order-data";
import type {
  PurchaseOrderActivity,
  PurchaseOrderActionPayload,
} from "../../src/lib/purchases/po-controls.functions";
const mode = new URLSearchParams(location.search).get("state") ?? "draft";
const state: PurchaseOrderDetail = {
  id: "order",
  version: 1,
  contact_id: "supplier",
  order_number: "PO-0042",
  order_date: "2026-11-01",
  currency_code: "USD",
  status: mode === "sent" ? "sent" : "draft",
  approval_state: mode === "pending" ? "pending" : mode === "sent" ? "approved" : "draft",
  created_by: "maker",
  submitted_by: mode === "pending" ? "maker" : null,
  submitted_at: null,
  second_approval_threshold_minor: location.search.includes("dual=1") ? 0 : null,
  first_reviewer_id: null,
  approved_by: null,
  approved_at: null,
  approval_comment: null,
  supplier_reference: null,
  expected_delivery_date: "2026-11-02",
  acknowledged_on: null,
  delivery_address: null,
  terms: null,
  subtotal_minor: 10000,
  tax_minor: 0,
  total_minor: 10000,
  memo: "Deliver during office hours",
  billed_bill_id: null,
  contacts: { name: "Acme Supply" },
  purchase_order_lines: [
    {
      id: "line",
      line_no: 1,
      description: "Office chairs",
      account_id: "account",
      quantity: 10,
      quantity_received: 0,
      quantity_billed: 0,
      unit_price_minor: 1000,
      net_minor: 10000,
      tax_rate_bps: 0,
      tax_minor: 0,
    },
  ],
};
const activity: PurchaseOrderActivity = { receipts: [], history: [], bills: [], returns: [] };
const copy = <T>(value: T): T => structuredClone(value);
export const getPurchaseOrder = async () => copy(state);
export const getPurchaseOrderActivity = async () => copy(activity);
export const managePurchaseOrder = async ({
  data,
}: {
  data: { action: string; version: number; payload?: PurchaseOrderActionPayload };
}) => {
  if (data.version !== state.version) throw new Error("Order changed; reload");
  if (data.action === "submit") {
    state.approval_state = "pending";
    state.submitted_by = "maker";
  }
  if (data.action === "approve") {
    if (state.second_approval_threshold_minor === 0 && !state.first_reviewer_id)
      state.first_reviewer_id = "reviewer";
    else state.approval_state = "approved";
  }
  if (data.action === "send") state.status = "sent";
  if (data.action === "metadata")
    Object.assign(state, {
      supplier_reference: data.payload?.supplierReference,
      expected_delivery_date: data.payload?.expectedDeliveryDate,
      acknowledged_on: data.payload?.acknowledgedOn,
      delivery_address: data.payload?.deliveryAddress,
      terms: data.payload?.terms,
    });
  state.version++;
  activity.history.push({
    id: crypto.randomUUID(),
    action: `purchase_order_${data.action}`,
    actor_user_id: "maker",
    details: {},
    created_at: new Date().toISOString(),
  });
  return copy(state);
};
export const receivePurchaseOrder = async ({
  data,
}: {
  data: {
    receiptDate: string;
    reference: string;
    lines: Array<{ lineId: string; receiveQuantity: number }>;
  };
}) => {
  const quantity = data.lines.reduce((sum, line) => sum + line.receiveQuantity, 0);
  state.purchase_order_lines[0].quantity_received = quantity;
  const fourWay = new URLSearchParams(location.search).get("fourway") === "on";
  state.purchase_order_lines[0].quantity_inspected = fourWay ? 0 : quantity;
  state.purchase_order_lines[0].quantity_accepted = fourWay ? 0 : quantity;
  state.status = "partially_received";
  state.version++;
  activity.receipts.push({
    id: "receipt",
    receipt_date: data.receiptDate,
    reference: data.reference,
    created_at: new Date().toISOString(),
    created_by: "maker",
    reversed_at: null,
    reversed_by: null,
    reversal_reason: null,
    lines: [{ line_id: "line", quantity }],
    inspection: null,
  });
  return { id: state.id, status: state.status, receiptId: "receipt", updated: 1 };
};
export const recordPurchaseOrderSupplierConfirmation = async ({
  data,
}: {
  data: {
    acknowledgedOn: string;
    supplierReference: string;
    lines: Array<{ lineId: string; confirmedQuantity: number; deliveryDate: string | null }>;
  };
}) => {
  state.acknowledged_on = data.acknowledgedOn;
  state.supplier_reference = data.supplierReference || state.supplier_reference;
  state.expected_delivery_date =
    data.lines
      .map((line) => line.deliveryDate)
      .filter((date): date is string => Boolean(date))
      .sort()
      .at(-1) ?? state.expected_delivery_date;
  state.version++;
  activity.history.unshift({
    id: crypto.randomUUID(),
    action: "supplier_confirmation",
    actor_user_id: "maker",
    details: {
      acknowledged_on: data.acknowledgedOn,
      supplier_reference: data.supplierReference,
      lines: data.lines.map((line) => ({
        lineId: line.lineId,
        confirmedQuantity: line.confirmedQuantity,
        deliveryDate: line.deliveryDate,
      })),
    },
    created_at: new Date().toISOString(),
  });
  return {
    id: state.id,
    orderId: state.id,
    status: state.status,
    version: state.version,
    replayed: false,
  };
};
export const reversePurchaseReceipt = async () => {
  state.purchase_order_lines[0].quantity_received = 0;
  activity.receipts[0].reversed_at = new Date().toISOString();
  return { id: state.id };
};
export const inspectPurchaseOrderReceipt = async ({
  data,
}: {
  data: {
    receiptId: string;
    lines: Array<{ lineId: string; acceptedQuantity: number; rejectedQuantity: number }>;
  };
}) => {
  const receipt = activity.receipts.find((item) => item.id === data.receiptId);
  if (!receipt) throw new Error("Receipt not found");
  receipt.inspection = {
    id: "inspection",
    created_at: new Date().toISOString(),
    created_by: "reviewer",
    reversed_at: null,
    reversal_reason: null,
    lines: data.lines,
  };
  state.purchase_order_lines[0].quantity_inspected = data.lines.reduce(
    (total, line) => total + line.acceptedQuantity + line.rejectedQuantity,
    0,
  );
  state.purchase_order_lines[0].quantity_accepted = data.lines.reduce(
    (total, line) => total + line.acceptedQuantity,
    0,
  );
  return { id: "inspection", receiptId: data.receiptId };
};
export const reversePurchaseOrderReceiptInspection = async ({
  data,
}: {
  data: { receiptId: string; reason: string };
}) => {
  const receipt = activity.receipts.find((item) => item.id === data.receiptId);
  if (!receipt?.inspection) throw new Error("Inspection not found");
  receipt.inspection.reversed_at = new Date().toISOString();
  receipt.inspection.reversal_reason = data.reason;
  state.purchase_order_lines[0].quantity_inspected = 0;
  state.purchase_order_lines[0].quantity_accepted = 0;
  return { id: receipt.inspection.id, receiptId: data.receiptId };
};
export const convertPurchaseOrderToBill = async () => ({ billId: "bill" });
export const savePurchaseOrder = async () => ({
  id: "new-order",
  orderNumber: "PO-0043",
  version: 1,
});
export const listPurchaseOrders = async ({ data }: { data: { status: string } }) => {
  const inspectionEnabled = location.search.includes("fourway=on");
  const rows =
    data.status === "billable" && inspectionEnabled
      ? []
      : [
          {
            id: "order",
            order_number: "PO-Queue",
            currency_code: "GBP",
            order_date: "2026-11-18",
            status: "partially_received",
            total_minor: 100,
            contacts: { name: "Queue supplier" },
            outstanding_lines: 1,
            inspection_lines: inspectionEnabled ? 1 : 0,
            billable_quantity: inspectionEnabled ? 0 : 1,
          },
        ];
  return { rows, total: rows.length, page: 1, pageSize: 25, inspectionEnabled };
};
export const listPayments = async ({ data }: { data: { q: string; page: number } }) => {
  const rows =
    data.q === "missing"
      ? []
      : [
          {
            id: "p1",
            payment_date: "2026-12-01",
            currency_code: "JPY",
            reference: "Tokyo-01",
            amount_minor: 1250,
            unallocated_minor: 100,
            contacts: { name: "Supplier A" },
            status: "paid",
          },
        ];
  return { rows, total: rows.length };
};
