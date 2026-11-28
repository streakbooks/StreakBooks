/** Pure URL helpers — safe for modules imported by client-facing server fns. */

export function razorpayHostedCheckoutUrl(input: {
  origin: string;
  subscriptionId: string;
  checkoutId: string;
  successUrl: string;
  cancelUrl: string;
  planName: string;
  email?: string;
  /** Digits-only or E.164; used as Razorpay Checkout prefill.contact */
  contact?: string;
}): string {
  const url = new URL(`${input.origin}/api/billing/razorpay/hosted`);
  url.searchParams.set("subscription_id", input.subscriptionId);
  url.searchParams.set("checkout_id", input.checkoutId);
  url.searchParams.set("success_url", input.successUrl);
  url.searchParams.set("cancel_url", input.cancelUrl);
  url.searchParams.set("plan_name", input.planName);
  if (input.email) url.searchParams.set("email", input.email);
  const contact = input.contact?.replace(/\D/g, "") ?? "";
  if (contact.length >= 10) url.searchParams.set("contact", contact);
  return url.toString();
}

export function razorpaySubscriptionReturnUrl(origin: string): string {
  return `${origin}/settings?section=subscription&checkout=success`;
}
