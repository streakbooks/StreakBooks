import { expect, it } from "vitest";
import { paymentAttempt } from "./payment-attempt";

it("retries an unchanged payment with one key and rotates after acknowledgement", () => {
  const attempt = paymentAttempt();
  const data = { companyId: "a", allocations: [{ billId: "b", amountMinor: 123 }] };
  const first = attempt.keyFor(data);
  expect(attempt.keyFor(structuredClone(data))).toBe(first);
  attempt.complete();
  expect(attempt.keyFor(data)).not.toBe(first);
});

it("separates changed instructions and independent forms", () => {
  const attempt = paymentAttempt();
  const data = { bankAccountId: "bank", amountMinor: 100 };
  const first = attempt.keyFor(data);
  expect(paymentAttempt().keyFor(data)).not.toBe(first);
  expect(attempt.keyFor({ ...data, amountMinor: 101 })).not.toBe(first);
});
