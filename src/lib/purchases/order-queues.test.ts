import { describe, expect, it } from "vitest";
import { orderListSearch, orderQueues } from "./order-queues";

describe("purchase order links", () => {
  it("restores each supported queue without forwarding unrelated parameters", () => {
    for (const [queue] of orderQueues) {
      expect(orderListSearch({ queue, companyId: "other" })).toEqual({ queue });
    }
  });

  it("falls back to the full list for malformed or unknown filters", () => {
    for (const queue of ["all", "unknown", ["late"], null, 1, { status: "billable" }]) {
      expect(orderListSearch({ queue })).toEqual({});
    }
  });
});
