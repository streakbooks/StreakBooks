import { describe, expect, it } from "vitest";
import { returnablePurchaseOrderQuantity } from "./po-return";

describe("purchase order return quantities", () => {
  it("limits a return to the source receipt and unbilled received quantity", () => {
    expect(
      returnablePurchaseOrderQuantity({
        sourceReceiptQuantity: 8,
        previouslyReturnedQuantity: 2,
        quantityReceived: 5,
        quantityBilled: 3,
      }),
    ).toBe(2);
  });

  it("does not allow a return to exceed current unbilled quantity", () => {
    expect(
      returnablePurchaseOrderQuantity({
        sourceReceiptQuantity: 8,
        previouslyReturnedQuantity: 1,
        quantityReceived: 7,
        quantityBilled: 6.5,
      }),
    ).toBe(0.5);
  });

  it("returns zero for fully billed, previously returned, or invalid data", () => {
    expect(
      returnablePurchaseOrderQuantity({
        sourceReceiptQuantity: 2,
        previouslyReturnedQuantity: 2,
        quantityReceived: 2,
        quantityBilled: 2,
      }),
    ).toBe(0);
    expect(() =>
      returnablePurchaseOrderQuantity({
        sourceReceiptQuantity: Number.NaN,
        previouslyReturnedQuantity: 0,
        quantityReceived: 1,
        quantityBilled: 0,
      }),
    ).toThrow(/finite/);
  });
});
