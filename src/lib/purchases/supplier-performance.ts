export type SupplierPerformanceOrder = {
  id: string;
  supplierId: string;
  orderDate: string;
  expectedDeliveryDate: string | null;
};

export type SupplierPerformanceLine = {
  orderId: string;
  orderedQuantity: number;
  receivedQuantity: number;
};

export type SupplierPerformanceReceipt = {
  orderId: string;
  receiptDate: string;
  reversedAt: string | null;
};

export type SupplierPerformanceSupplier = { id: string; name: string };

export type SupplierPerformanceRow = {
  supplierId: string;
  supplierName: string;
  orderCount: number;
  openOrderCount: number;
  lateOpenOrderCount: number;
  orderedQuantity: number;
  receivedQuantity: number;
  fillRatePercent: number | null;
  onTimeEligibleOrders: number;
  onTimeOrders: number;
  onTimeRatePercent: number | null;
  averageLeadTimeDays: number | null;
};

function validQuantity(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function percent(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

function daysBetween(start: string, end: string): number | null {
  const startTime = Date.parse(`${start}T00:00:00Z`);
  const endTime = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime) return null;
  return Math.floor((endTime - startTime) / 86_400_000);
}

export function calculateSupplierPerformance(input: {
  orders: SupplierPerformanceOrder[];
  lines: SupplierPerformanceLine[];
  receipts: SupplierPerformanceReceipt[];
  suppliers: SupplierPerformanceSupplier[];
  asOfDate: string;
}): SupplierPerformanceRow[] {
  const suppliers = new Map(input.suppliers.map((supplier) => [supplier.id, supplier.name]));
  const orders = new Map(input.orders.map((order) => [order.id, order]));
  const quantities = new Map<string, { ordered: number; received: number }>();
  for (const line of input.lines) {
    if (!orders.has(line.orderId)) continue;
    const current = quantities.get(line.orderId) ?? { ordered: 0, received: 0 };
    current.ordered += validQuantity(line.orderedQuantity);
    current.received += validQuantity(line.receivedQuantity);
    quantities.set(line.orderId, current);
  }

  const lastReceiptByOrder = new Map<string, string>();
  for (const receipt of input.receipts) {
    if (receipt.reversedAt || !orders.has(receipt.orderId)) continue;
    const current = lastReceiptByOrder.get(receipt.orderId);
    if (!current || receipt.receiptDate > current) {
      lastReceiptByOrder.set(receipt.orderId, receipt.receiptDate);
    }
  }

  const totals = new Map<
    string,
    {
      orderCount: number;
      openOrderCount: number;
      lateOpenOrderCount: number;
      orderedQuantity: number;
      receivedQuantity: number;
      onTimeEligibleOrders: number;
      onTimeOrders: number;
      leadTimeTotal: number;
      leadTimeCount: number;
    }
  >();

  for (const order of input.orders) {
    if (!suppliers.has(order.supplierId)) continue;
    const quantity = quantities.get(order.id) ?? { ordered: 0, received: 0 };
    if (quantity.ordered <= 0) continue;
    const current = totals.get(order.supplierId) ?? {
      orderCount: 0,
      openOrderCount: 0,
      lateOpenOrderCount: 0,
      orderedQuantity: 0,
      receivedQuantity: 0,
      onTimeEligibleOrders: 0,
      onTimeOrders: 0,
      leadTimeTotal: 0,
      leadTimeCount: 0,
    };
    const remaining = Math.max(0, quantity.ordered - quantity.received);
    current.orderCount += 1;
    current.orderedQuantity += quantity.ordered;
    current.receivedQuantity += quantity.received;
    if (remaining > 0.000001) {
      current.openOrderCount += 1;
      if (order.expectedDeliveryDate && order.expectedDeliveryDate < input.asOfDate) {
        current.lateOpenOrderCount += 1;
      }
    }

    const completionDate = lastReceiptByOrder.get(order.id);
    if (remaining <= 0.000001 && completionDate && order.expectedDeliveryDate) {
      current.onTimeEligibleOrders += 1;
      if (completionDate <= order.expectedDeliveryDate) current.onTimeOrders += 1;
    }
    if (remaining <= 0.000001 && completionDate) {
      const leadTime = daysBetween(order.orderDate, completionDate);
      if (leadTime !== null) {
        current.leadTimeTotal += leadTime;
        current.leadTimeCount += 1;
      }
    }
    totals.set(order.supplierId, current);
  }

  return [...totals.entries()]
    .map(([supplierId, total]) => ({
      supplierId,
      supplierName: suppliers.get(supplierId) ?? "Supplier",
      orderCount: total.orderCount,
      openOrderCount: total.openOrderCount,
      lateOpenOrderCount: total.lateOpenOrderCount,
      orderedQuantity: Number(total.orderedQuantity.toFixed(6)),
      receivedQuantity: Number(total.receivedQuantity.toFixed(6)),
      fillRatePercent: percent(total.receivedQuantity, total.orderedQuantity),
      onTimeEligibleOrders: total.onTimeEligibleOrders,
      onTimeOrders: total.onTimeOrders,
      onTimeRatePercent: percent(total.onTimeOrders, total.onTimeEligibleOrders),
      averageLeadTimeDays: total.leadTimeCount
        ? Number((total.leadTimeTotal / total.leadTimeCount).toFixed(1))
        : null,
    }))
    .sort(
      (left, right) =>
        right.orderCount - left.orderCount || left.supplierName.localeCompare(right.supplierName),
    );
}
