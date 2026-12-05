import { describe, expect, it } from "vitest";
import { calculateSupplierPerformance } from "./supplier-performance";

describe("calculateSupplierPerformance", () => {
  it("uses receipt completion dates and excludes reversed receipts from on-time scoring", () => {
    const rows = calculateSupplierPerformance({
      asOfDate: "2026-12-04",
      suppliers: [{ id: "supplier-a", name: "Acme" }],
      orders: [
        {
          id: "on-time",
          supplierId: "supplier-a",
          orderDate: "2026-11-01",
          expectedDeliveryDate: "2026-11-08",
        },
        {
          id: "late",
          supplierId: "supplier-a",
          orderDate: "2026-11-02",
          expectedDeliveryDate: "2026-11-09",
        },
      ],
      lines: [
        { orderId: "on-time", orderedQuantity: 5, receivedQuantity: 5 },
        { orderId: "late", orderedQuantity: 5, receivedQuantity: 5 },
      ],
      receipts: [
        { orderId: "on-time", receiptDate: "2026-11-08", reversedAt: null },
        { orderId: "late", receiptDate: "2026-11-10", reversedAt: null },
        { orderId: "late", receiptDate: "2026-11-04", reversedAt: "2026-11-05T10:00:00Z" },
      ],
    });

    expect(rows).toEqual([
      expect.objectContaining({
        supplierName: "Acme",
        orderCount: 2,
        orderedQuantity: 10,
        receivedQuantity: 10,
        fillRatePercent: 100,
        onTimeEligibleOrders: 2,
        onTimeOrders: 1,
        onTimeRatePercent: 50,
        averageLeadTimeDays: 7.5,
      }),
    ]);
  });

  it("counts late outstanding quantities but does not score incomplete or undated orders", () => {
    const [row] = calculateSupplierPerformance({
      asOfDate: "2026-12-04",
      suppliers: [{ id: "supplier-a", name: "Acme" }],
      orders: [
        {
          id: "late-open",
          supplierId: "supplier-a",
          orderDate: "2026-10-01",
          expectedDeliveryDate: "2026-10-10",
        },
        {
          id: "undated",
          supplierId: "supplier-a",
          orderDate: "2026-11-01",
          expectedDeliveryDate: null,
        },
      ],
      lines: [
        { orderId: "late-open", orderedQuantity: 4, receivedQuantity: 2 },
        { orderId: "undated", orderedQuantity: 2, receivedQuantity: 2 },
      ],
      receipts: [{ orderId: "undated", receiptDate: "2026-11-03", reversedAt: null }],
    });

    expect(row).toMatchObject({
      orderCount: 2,
      openOrderCount: 1,
      lateOpenOrderCount: 1,
      orderedQuantity: 6,
      receivedQuantity: 4,
      fillRatePercent: 66.7,
      onTimeEligibleOrders: 0,
      onTimeRatePercent: null,
    });
  });

  it("ignores orphan lines and receipts and returns no artificial zero-score suppliers", () => {
    expect(
      calculateSupplierPerformance({
        asOfDate: "2026-12-04",
        suppliers: [{ id: "supplier-a", name: "Acme" }],
        orders: [],
        lines: [{ orderId: "orphan", orderedQuantity: 5, receivedQuantity: 0 }],
        receipts: [{ orderId: "orphan", receiptDate: "2026-12-01", reversedAt: null }],
      }),
    ).toEqual([]);
  });
});
