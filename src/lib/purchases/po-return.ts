/** Returnable quantity is limited by both the source receipt and current unbilled stock. */
export function returnablePurchaseOrderQuantity(input: {
  sourceReceiptQuantity: number;
  previouslyReturnedQuantity: number;
  quantityReceived: number;
  quantityBilled: number;
}): number {
  const values = Object.values(input);
  if (values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error("Return quantities must be finite and non-negative");
  }
  const sourceRemaining = Math.max(
    0,
    input.sourceReceiptQuantity - input.previouslyReturnedQuantity,
  );
  const unbilledReceived = Math.max(0, input.quantityReceived - input.quantityBilled);
  return Number(Math.min(sourceRemaining, unbilledReceived).toFixed(6));
}
