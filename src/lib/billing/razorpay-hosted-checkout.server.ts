import { assertCheckoutOrigin } from "@/lib/billing/checkout-origin";

const htmlHeaders = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeJs(value: string): string {
  return JSON.stringify(value);
}

function parseHostedIds(url: URL): { subscriptionId: string; checkoutId: string } | null {
  const subscriptionId = (url.searchParams.get("subscription_id") ?? "").trim();
  const checkoutId = (url.searchParams.get("checkout_id") ?? "").trim();
  if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId)) return null;
  if (!/^[0-9a-f-]{36}$/i.test(checkoutId)) return null;
  return { subscriptionId, checkoutId };
}

async function assertCheckoutOwnsSubscription(
  checkoutId: string,
  subscriptionId: string,
): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: checkout, error } = await supabaseAdmin
    .from("billing_checkouts" as never)
    .select("id, provider, provider_session_id" as never)
    .eq("id" as never, checkoutId as never)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = checkout as {
    provider: string;
    provider_session_id: string | null;
  } | null;
  return Boolean(row && row.provider === "razorpay" && row.provider_session_id === subscriptionId);
}

/**
 * Razorpay redirect callback (used when Checkout.js redirect mode is the fallback).
 */
export async function handleRazorpayHostedCheckoutReturn(request: Request): Promise<Response> {
  const url = new URL(request.url);
  let params = url.searchParams;
  if (request.method === "POST") {
    try {
      const form = await request.formData();
      const merged = new URLSearchParams(params);
      for (const [key, value] of form.entries()) {
        if (typeof value === "string") merged.set(key, value);
      }
      params = merged;
    } catch {
      // keep query params
    }
  } else if (request.method !== "GET") {
    return new Response("Method Not Allowed", { status: 405, headers: htmlHeaders });
  }

  const successUrl = (params.get("success_url") ?? "").trim();
  const cancelUrl = (params.get("cancel_url") ?? "").trim();
  const checkoutId = (params.get("checkout_id") ?? "").trim();
  const subscriptionId = (
    params.get("subscription_id") ??
    params.get("razorpay_subscription_id") ??
    ""
  ).trim();

  const requestHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const requestProto = request.headers.get("x-forwarded-proto") ?? "https";

  let successOrigin: string;
  let cancelOrigin: string;
  try {
    successOrigin = assertCheckoutOrigin(successUrl, { host: requestHost, proto: requestProto });
    cancelOrigin = assertCheckoutOrigin(cancelUrl, { host: requestHost, proto: requestProto });
  } catch {
    return new Response("The return address is not allowed.", {
      status: 400,
      headers: htmlHeaders,
    });
  }
  if (successOrigin !== cancelOrigin) {
    return new Response("Return addresses must share one origin.", {
      status: 400,
      headers: htmlHeaders,
    });
  }

  const errorCode = (params.get("error[code]") ?? params.get("error_code") ?? "").trim();
  const paymentId = (params.get("razorpay_payment_id") ?? "").trim();
  const hasSuccessToken =
    Boolean(paymentId) ||
    Boolean((params.get("razorpay_signature") ?? "").trim()) ||
    Boolean((params.get("razorpay_subscription_id") ?? "").trim());

  if (errorCode || !hasSuccessToken) {
    return Response.redirect(cancelUrl, 303);
  }

  if (checkoutId && /^sub_[A-Za-z0-9]+$/.test(subscriptionId)) {
    try {
      const ok = await assertCheckoutOwnsSubscription(checkoutId, subscriptionId);
      if (!ok) return Response.redirect(cancelUrl, 303);
    } catch {
      return Response.redirect(cancelUrl, 303);
    }
  }

  return Response.redirect(successUrl, 303);
}

/** Optional status probe for Settings refresh after the user returns from Razorpay. */
export async function handleRazorpayHostedCheckoutStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  const ids = parseHostedIds(new URL(request.url));
  if (!ids) {
    return new Response(JSON.stringify({ error: "invalid_ids" }), {
      status: 400,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
  try {
    const ok = await assertCheckoutOwnsSubscription(ids.checkoutId, ids.subscriptionId);
    if (!ok) {
      return new Response(JSON.stringify({ error: "not_found" }), {
        status: 404,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }
    const { createRazorpayClient } = await import("@/lib/billing/providers/razorpay.server");
    const sub = await createRazorpayClient().request(
      "GET",
      `subscriptions/${encodeURIComponent(ids.subscriptionId)}`,
    );
    const status = typeof sub["status"] === "string" ? sub["status"] : "unknown";
    const ready = /^(authenticated|active|completed)$/i.test(status);
    return new Response(JSON.stringify({ status, ready }), {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "status_failed";
    return new Response(JSON.stringify({ error: message }), {
      status: 503,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
}

/**
 * Stripe Checkout / ChatGPT / Netflix-style handoff:
 * leave StreakBooks for Razorpay’s hosted subscription page (`short_url`), then return via
 * browser back / Settings. Webhooks update entitlements — no custom waiting room.
 *
 * Fallback: Checkout.js `redirect: true` + callback_url when short_url is unavailable.
 */
export async function handleRazorpayHostedCheckout(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return new Response("Method Not Allowed", { status: 405, headers: htmlHeaders });
  }

  const url = new URL(request.url);
  const ids = parseHostedIds(url);
  const successUrl = (url.searchParams.get("success_url") ?? "").trim();
  const cancelUrl = (url.searchParams.get("cancel_url") ?? "").trim();
  const planName = (url.searchParams.get("plan_name") ?? "StreakBooks").trim().slice(0, 80);
  const email = (url.searchParams.get("email") ?? "").trim().slice(0, 160);
  const contact = (url.searchParams.get("contact") ?? "").trim().replace(/\D/g, "").slice(0, 15);
  const preferJs = url.searchParams.get("checkout") === "js";

  if (!ids) {
    return new Response("Missing subscription or checkout.", { status: 400, headers: htmlHeaders });
  }

  const requestHost = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const requestProto = request.headers.get("x-forwarded-proto") ?? "https";
  let successOrigin: string;
  let cancelOrigin: string;
  try {
    successOrigin = assertCheckoutOrigin(successUrl, { host: requestHost, proto: requestProto });
    cancelOrigin = assertCheckoutOrigin(cancelUrl, { host: requestHost, proto: requestProto });
  } catch {
    return new Response("The return address is not allowed.", {
      status: 400,
      headers: htmlHeaders,
    });
  }
  if (successOrigin !== cancelOrigin) {
    return new Response("Return addresses must share one origin.", {
      status: 400,
      headers: htmlHeaders,
    });
  }

  const keyId = process.env["RAZORPAY_KEY_ID"]?.trim() ?? "";
  if (!keyId.startsWith("rzp_")) {
    return new Response("Razorpay is not configured.", { status: 503, headers: htmlHeaders });
  }

  try {
    const ok = await assertCheckoutOwnsSubscription(ids.checkoutId, ids.subscriptionId);
    if (!ok) {
      return new Response("Checkout does not match this Razorpay subscription.", {
        status: 404,
        headers: htmlHeaders,
      });
    }
  } catch {
    return new Response("Could not verify checkout.", { status: 503, headers: htmlHeaders });
  }

  let shortUrl: string | null = null;
  try {
    const { createRazorpayClient } = await import("@/lib/billing/providers/razorpay.server");
    const sub = await createRazorpayClient().request(
      "GET",
      `subscriptions/${encodeURIComponent(ids.subscriptionId)}`,
    );
    const status = typeof sub["status"] === "string" ? sub["status"] : "";
    if (/^(authenticated|active|completed)$/i.test(status)) {
      return Response.redirect(successUrl, 302);
    }
    shortUrl = typeof sub["short_url"] === "string" ? sub["short_url"] : null;
  } catch {
    shortUrl = null;
  }

  // Primary: same-window redirect to Razorpay’s subscription page (Dashboard subscription link).
  // This is the UPI Autopay path that works; webhooks update StreakBooks while the user is away.
  if (shortUrl && !preferJs) {
    return Response.redirect(shortUrl, 302);
  }

  const returnUrl = new URL(`${successOrigin}/api/billing/razorpay/hosted/return`);
  returnUrl.searchParams.set("checkout_id", ids.checkoutId);
  returnUrl.searchParams.set("subscription_id", ids.subscriptionId);
  returnUrl.searchParams.set("success_url", successUrl);
  returnUrl.searchParams.set("cancel_url", cancelUrl);

  const title = escapeHtml("Redirecting to secure checkout");
  const body = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif;
      background: #fff; color: #0f172a;
    }
    main { text-align: center; padding: 1.5rem; }
    h1 { margin: 0 0 0.5rem; font-size: 1.05rem; font-weight: 600; }
    p { margin: 0; color: #64748b; font-size: 0.92rem; }
    .spin {
      width: 1.25rem; height: 1.25rem; margin: 1.25rem auto 0;
      border: 2px solid #e2e8f0; border-top-color: #0f172a; border-radius: 999px;
      animation: spin 0.7s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <main>
    <h1>Redirecting to secure checkout</h1>
    <p>Complete payment with Razorpay, then return to StreakBooks.</p>
    <div class="spin" role="status" aria-label="Loading"></div>
  </main>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <script>
    (function () {
      var cancelUrl = ${escapeJs(cancelUrl)};
      var options = {
        key: ${escapeJs(keyId)},
        subscription_id: ${escapeJs(ids.subscriptionId)},
        name: "StreakBooks",
        description: ${escapeJs(planName)},
        notes: { checkout_id: ${escapeJs(ids.checkoutId)} },
        theme: { color: "#0f172a" },
        redirect: true,
        callback_url: ${escapeJs(returnUrl.toString())},
      };
      var prefill = {};
      ${email ? `prefill.email = ${escapeJs(email)};` : ""}
      ${contact ? `prefill.contact = ${escapeJs(contact)};` : ""}
      if (Object.keys(prefill).length) options.prefill = prefill;
      try {
        new Razorpay(options).open();
      } catch (error) {
        document.querySelector("h1").textContent = "Could not open checkout";
        document.querySelector("p").textContent =
          (error && error.message) || "Return to Settings and try again.";
        document.querySelector(".spin").style.display = "none";
        var a = document.createElement("a");
        a.href = cancelUrl;
        a.textContent = "Return to StreakBooks";
        document.querySelector("main").appendChild(a);
      }
    })();
  </script>
</body>
</html>`;

  return new Response(body, { status: 200, headers: htmlHeaders });
}
