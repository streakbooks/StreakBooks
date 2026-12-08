/** One mounted payment form owns one attempt, including retries after a lost response. */
export function paymentAttempt() {
  let last: { request: string; key: string } | undefined;
  return {
    keyFor(data: object) {
      const request = JSON.stringify(data);
      if (last?.request !== request) last = { request, key: `pay-${crypto.randomUUID()}` };
      return last.key;
    },
    complete() {
      last = undefined;
    },
  };
}
