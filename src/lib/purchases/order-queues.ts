export const orderQueues = [
  ["outstanding", "Outstanding deliveries"],
  ["inspection", "Awaiting inspection"],
  ["billable", "Ready to bill"],
  ["late", "Late deliveries"],
] as const;

export function visibleOrderQueues(inspectionEnabled = false) {
  return orderQueues.filter(([key]) => key !== "inspection" || inspectionEnabled);
}

export function orderListSearch(input: Record<string, unknown>): { queue?: string } {
  const queue = input["queue"];
  return typeof queue === "string" &&
    (orderQueues.some(([key]) => key === queue) ||
      [
        "draft",
        "pending",
        "approved",
        "rejected",
        "sent",
        "partially_received",
        "billed",
        "cancelled",
      ].includes(queue))
    ? { queue }
    : {};
}
