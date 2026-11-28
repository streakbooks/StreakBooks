import { assertCheckoutOrigin } from "@/lib/billing/checkout-origin";

const htmlHeaders = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
};

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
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
    .select("id, provider, provider_session_id, status" as never)
    .eq("id" as never, checkoutId as never)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = checkout as {
    id: string;
    provider: string;
    provider_session_id: string | null;
    status: string;
  } | null;
  return Boolean(row && row.provider === "razorpay" && row.provider_session_id === subscriptionId);
}

function isAuthorisedSubscriptionStatus(status: string): boolean {
  return /^(authenticated|active|completed)$/i.test(status.trim());
}

/**
 * Status probe for the hosted bridge — confirms checkout ownership then reads Razorpay.
 * Used so Authorise → short_url can return to StreakBooks after mandate auth.
 */
export async function handleRazorpayHostedCheckoutStatus(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: "method_not_allowed" }), {
      status: 405,
      headers: jsonHeaders,
    });
  }
  const ids = parseHostedIds(new URL(request.url));
  if (!ids) {
    return new Response(JSON.stringify({ error: "invalid_ids" }), {
      status: 400,
      headers: jsonHeaders,
    });
  }
  try {
    const ok = await assertCheckoutOwnsSubscription(ids.checkoutId, ids.subscriptionId);
    if (!ok) {
      return new Response(JSON.stringify({ error: "not_found" }), {
        status: 404,
        headers: jsonHeaders,
      });
    }
    const { createRazorpayClient } = await import("@/lib/billing/providers/razorpay.server");
    const sub = await createRazorpayClient().request(
      "GET",
      `subscriptions/${encodeURIComponent(ids.subscriptionId)}`,
    );
    const status = typeof sub["status"] === "string" ? sub["status"] : "unknown";
    return new Response(
      JSON.stringify({
        status,
        ready: isAuthorisedSubscriptionStatus(status),
      }),
      { status: 200, headers: jsonHeaders },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "status_failed";
    return new Response(JSON.stringify({ error: message }), { status: 503, headers: jsonHeaders });
  }
}

/**
 * Bridge page for subscription authorisation.
 *
 * Prefer Razorpay's subscription `short_url` (same page that works from the Dashboard).
 * Standard Checkout.js QR for UPI Autopay often sticks on "Refresh QR" in Test Mode;
 * short_url is the reliable path. We keep this origin open, open/redirect to short_url,
 * poll status, then return to StreakBooks.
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
  const forceCheckoutJs = url.searchParams.get("checkout") === "js";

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
  const isTestMode = keyId.startsWith("rzp_test_");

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
  let providerStatus = "unknown";
  try {
    const { createRazorpayClient } = await import("@/lib/billing/providers/razorpay.server");
    const sub = await createRazorpayClient().request(
      "GET",
      `subscriptions/${encodeURIComponent(ids.subscriptionId)}`,
    );
    shortUrl = typeof sub["short_url"] === "string" ? sub["short_url"] : null;
    providerStatus = typeof sub["status"] === "string" ? sub["status"] : "unknown";
  } catch {
    shortUrl = null;
  }

  if (isAuthorisedSubscriptionStatus(providerStatus)) {
    return Response.redirect(successUrl, 302);
  }

  const title = escapeHtml(`Pay for ${planName}`);
  const statusPath = `/api/billing/razorpay/hosted/status?subscription_id=${encodeURIComponent(ids.subscriptionId)}&checkout_id=${encodeURIComponent(ids.checkoutId)}`;
  const testTip = isTestMode
    ? `<div class="tip" role="status">
        <strong>Razorpay Test Mode</strong>
        <p>On the Razorpay page choose <b>UPI</b> → <b>Enter UPI ID</b> and use <code>success@razorpay</code>. Scanning the QR with PhonePe/GPay will not complete in Test Mode.</p>
      </div>`
    : "";

  // Primary path: subscription short_url (Dashboard “Subscription link”) — proven for UPI Autopay.
  if (shortUrl && !forceCheckoutJs) {
    const body = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: #0f1115; color: #f5f5f5; }
    main { max-width: 32rem; padding: 1.5rem; text-align: center; }
    p { line-height: 1.5; color: #c4c4c4; }
    a, button.linkish { color: #f0abfc; background: none; border: 0; font: inherit; cursor: pointer; text-decoration: underline; }
    .tip { text-align: left; margin: 1rem 0; padding: 0.9rem 1rem; border-radius: 0.75rem;
      background: #3f1d2e; border: 1px solid #9d174d; color: #fce7f3; }
    .tip code { background: #1f2937; color: #f9a8d4; padding: 0.1rem 0.35rem; border-radius: 0.25rem; }
    .tip p { color: #fce7f3; margin: 0.4rem 0 0; font-size: 0.92rem; }
    .cta { display: inline-block; margin: 1rem 0; padding: 0.75rem 1.25rem; border-radius: 0.5rem;
      background: #c026a4; color: #fff; text-decoration: none; font-weight: 600; }
    .cta:hover { filter: brightness(1.05); }
    .status { min-height: 1.25rem; font-size: 0.9rem; }
  </style>
</head>
<body>
  <main>
    <h1>Complete UPI AutoPay on Razorpay</h1>
    <p>You will authorise the new mandate on Razorpay’s subscription page (same as the Dashboard subscription link). This tab watches for confirmation and brings you back.</p>
    ${testTip}
    <p><a class="cta" id="pay" href=${escapeJs(shortUrl)} rel="noopener">Continue to Razorpay</a></p>
    <p class="status" id="status">Waiting for mandate authorisation…</p>
    <p><a href=${escapeJs(cancelUrl)}>Cancel and go back</a></p>
  </main>
  <script>
    (function () {
      var successUrl = ${escapeJs(successUrl)};
      var shortUrl = ${escapeJs(shortUrl)};
      var statusUrl = ${escapeJs(statusPath)};
      var pay = document.getElementById("pay");
      var statusEl = document.getElementById("status");
      var opened = null;

      function openPay() {
        opened = window.open(shortUrl, "streakbooks_razorpay_pay");
        if (!opened) {
          statusEl.textContent = "Popup blocked — opening Razorpay in this tab…";
          window.location.assign(shortUrl);
          return;
        }
        statusEl.textContent = "Razorpay opened. Complete UPI authorisation there — this page will continue automatically.";
      }

      pay.addEventListener("click", function (event) {
        event.preventDefault();
        openPay();
      });

      openPay();

      var ticks = 0;
      var timer = setInterval(async function () {
        ticks += 1;
        if (ticks > 180) {
          clearInterval(timer);
          statusEl.textContent = "Still waiting. Finish on Razorpay, then refresh Subscription settings.";
          return;
        }
        try {
          var res = await fetch(statusUrl, { credentials: "same-origin", cache: "no-store" });
          if (!res.ok) return;
          var data = await res.json();
          if (data && data.ready) {
            clearInterval(timer);
            statusEl.textContent = "Mandate confirmed — returning to StreakBooks…";
            try { if (opened && !opened.closed) opened.close(); } catch (e) {}
            window.location.replace(successUrl);
          }
        } catch (e) {}
      }, 2000);
    })();
  </script>
</body>
</html>`;
    return new Response(body, { status: 200, headers: htmlHeaders });
  }

  // Fallback when Razorpay did not return short_url (rare) or ?checkout=js was forced.
  const email = (url.searchParams.get("email") ?? "").trim().slice(0, 160);
  const contact = (url.searchParams.get("contact") ?? "").trim().replace(/\D/g, "").slice(0, 15);
  const body = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: #0f1115; color: #f5f5f5; }
    main { max-width: 32rem; padding: 1.5rem; text-align: center; }
    p { line-height: 1.5; color: #c4c4c4; }
    a { color: #f0abfc; }
    .tip { text-align: left; margin: 1rem 0; padding: 0.9rem 1rem; border-radius: 0.75rem;
      background: #3f1d2e; border: 1px solid #9d174d; color: #fce7f3; }
    .tip code { background: #1f2937; color: #f9a8d4; padding: 0.1rem 0.35rem; border-radius: 0.25rem; }
    .tip p { color: #fce7f3; margin: 0.4rem 0 0; font-size: 0.92rem; }
  </style>
</head>
<body>
  <main>
    <h1>Opening Razorpay…</h1>
    <p>Complete payment in the Razorpay window. You will return to StreakBooks automatically.</p>
    ${testTip}
    <p><a id="cancel" href=${escapeJs(cancelUrl)}>Cancel and go back</a></p>
  </main>
  <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
  <script>
    (function () {
      var successUrl = ${escapeJs(successUrl)};
      var cancelUrl = ${escapeJs(cancelUrl)};
      var options = {
        key: ${escapeJs(keyId)},
        subscription_id: ${escapeJs(ids.subscriptionId)},
        name: "StreakBooks",
        description: ${escapeJs(planName)},
        notes: { checkout_id: ${escapeJs(ids.checkoutId)} },
        theme: { color: "#c026a4" },
        retry: { enabled: true, max_count: 3 },
        handler: function () { window.location.replace(successUrl); },
        modal: {
          confirm_close: true,
          ondismiss: function () { window.location.replace(cancelUrl); }
        }
      };
      var prefill = {};
      ${email ? `prefill.email = ${escapeJs(email)};` : ""}
      ${contact ? `prefill.contact = ${escapeJs(contact)};` : ""}
      if (Object.keys(prefill).length) options.prefill = prefill;
      try {
        var checkout = new Razorpay(options);
        checkout.on("payment.failed", function () { window.location.replace(cancelUrl); });
        checkout.open();
      } catch (error) {
        document.querySelector("h1").textContent = "Could not open Razorpay";
        document.querySelector("p").textContent =
          error && error.message ? error.message : "Try again from Subscription settings.";
      }
    })();
  </script>
</body>
</html>`;

  return new Response(body, { status: 200, headers: htmlHeaders });
}
