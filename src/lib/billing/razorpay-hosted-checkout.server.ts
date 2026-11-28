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

function bridgeShell(input: {
  title: string;
  planName: string;
  successUrl: string;
  cancelUrl: string;
  shortUrl: string | null;
  statusPath: string;
  isTestMode: boolean;
  keyId: string;
  subscriptionId: string;
  checkoutId: string;
  email: string;
  contact: string;
  useCheckoutJs: boolean;
}): string {
  const testTip = input.isTestMode
    ? `<aside class="callout" role="note">
        <div class="callout-label">Test mode</div>
        <p>On Razorpay choose <strong>UPI → Enter UPI ID</strong> and use <code>success@razorpay</code>. Scanning with PhonePe or GPay will not complete in test mode.</p>
      </aside>`
    : "";

  const paySection = input.shortUrl
    ? `<div class="actions">
        <a class="btn-primary" id="pay" href=${escapeJs(input.shortUrl)} target="_blank" rel="noopener noreferrer">Continue to Razorpay</a>
        <button type="button" class="btn-secondary" id="recheck">I've finished on Razorpay</button>
      </div>
      <p class="hint">Razorpay opens in a <strong>new tab</strong>. Keep this StreakBooks page open — we return you here when the mandate is confirmed.</p>`
    : `<div class="actions">
        <button type="button" class="btn-primary" id="pay-js">Continue to Razorpay</button>
        <button type="button" class="btn-secondary" id="recheck">I've finished on Razorpay</button>
      </div>
      <p class="hint">Complete authorisation in the Razorpay window. This StreakBooks page stays open and brings you back.</p>`;

  const checkoutJs =
    input.useCheckoutJs || !input.shortUrl
      ? `<script src="https://checkout.razorpay.com/v1/checkout.js"></script>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(input.title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      /* Match StreakBooks default tokens (src/styles.css) */
      --bg: #faf8f5;
      --card: #ffffff;
      --fg: #292631;
      --muted: #6b6575;
      --border: #e8e2ea;
      --primary: #563d57;
      --primary-ink: #ffffff;
      --accent: #f3eef3;
      --success-soft: #eaf8ef;
      --success-ink: #2f8f57;
      --warning-soft: #fff6e8;
      --warning-ink: #b7791f;
      --shadow: 0 18px 50px rgba(41, 38, 49, 0.08);
      --radius: 16px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif;
      background:
        radial-gradient(1100px 480px at 8% -8%, #f3eef3 0%, transparent 55%),
        radial-gradient(900px 420px at 100% 0%, #eaf8ef 0%, transparent 48%),
        var(--bg);
      color: var(--fg);
      display: grid;
      place-items: center;
      padding: 24px 16px;
    }
    .shell { width: min(440px, 100%); }
    .brand {
      display: flex; align-items: center; justify-content: center; gap: 10px;
      margin-bottom: 20px;
    }
    .brand img { height: 28px; width: auto; display: block; }
    .brand span {
      font-size: 15px; font-weight: 600; letter-spacing: -0.01em; color: var(--fg);
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 28px 26px 24px;
    }
    h1 {
      margin: 0 0 8px; font-size: 1.35rem; line-height: 1.25;
      letter-spacing: -0.02em; font-weight: 700; text-align: center;
    }
    .lede {
      margin: 0 0 20px; text-align: center; color: var(--muted);
      font-size: 0.95rem; line-height: 1.55;
    }
    .meta {
      display: grid; gap: 10px; margin: 0 0 18px;
      padding: 14px 14px; border-radius: 12px; background: var(--accent);
      border: 1px solid #e4dae6;
    }
    .meta-row {
      display: flex; justify-content: space-between; gap: 12px;
      font-size: 0.88rem;
    }
    .meta-row span:first-child { color: var(--muted); }
    .meta-row span:last-child { font-weight: 600; text-align: right; }
    .callout {
      text-align: left; margin: 0 0 18px; padding: 12px 14px;
      border-radius: 12px; background: var(--warning-soft);
      border: 1px solid #F3E0C0; color: var(--warning-ink);
    }
    .callout-label {
      font-size: 0.72rem; font-weight: 700; letter-spacing: 0.06em;
      text-transform: uppercase; margin-bottom: 4px;
    }
    .callout p { margin: 0; font-size: 0.88rem; line-height: 1.45; color: var(--warning-ink); }
    .callout code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      background: #fff; border: 1px solid #F3E0C0; border-radius: 6px;
      padding: 1px 6px; font-size: 0.84em;
    }
    .actions { display: grid; gap: 10px; margin-bottom: 12px; }
    .btn-primary, .btn-secondary {
      display: inline-flex; align-items: center; justify-content: center;
      min-height: 44px; padding: 0 18px; border-radius: 10px;
      font: inherit; font-weight: 600; font-size: 0.95rem;
      text-decoration: none; cursor: pointer; border: 1px solid transparent;
      transition: transform 150ms ease, filter 150ms ease, background 150ms ease;
    }
    .btn-primary {
      background: var(--primary); color: var(--primary-ink);
      box-shadow: 0 8px 20px rgba(86, 61, 87, 0.22);
    }
    .btn-primary:hover { filter: brightness(1.04); }
    .btn-primary:active { transform: translateY(1px); }
    .btn-secondary {
      background: #fff; color: var(--fg); border-color: var(--border);
    }
    .btn-secondary:hover { background: var(--accent); }
    .hint {
      margin: 0 0 16px; text-align: center; color: var(--muted);
      font-size: 0.84rem; line-height: 1.5;
    }
    .status {
      display: flex; align-items: center; justify-content: center; gap: 10px;
      min-height: 44px; margin: 0 0 14px; padding: 10px 12px;
      border-radius: 12px; background: #FBFDFF; border: 1px solid var(--border);
      color: var(--muted); font-size: 0.9rem;
    }
    .status[data-state="waiting"] { color: var(--muted); }
    .status[data-state="ready"] {
      background: var(--success-soft); border-color: #C9EBD5; color: var(--success-ink);
    }
    .dot {
      width: 8px; height: 8px; border-radius: 999px; background: var(--primary);
      flex: 0 0 auto;
      animation: pulse 1.2s ease-in-out infinite;
    }
    .status[data-state="ready"] .dot {
      background: var(--success-ink); animation: none;
    }
    @keyframes pulse {
      0%, 100% { opacity: 0.35; transform: scale(0.9); }
      50% { opacity: 1; transform: scale(1); }
    }
    @media (prefers-reduced-motion: reduce) {
      .dot { animation: none; }
      .btn-primary, .btn-secondary { transition: none; }
    }
    .footer {
      display: flex; justify-content: center; gap: 16px; flex-wrap: wrap;
      font-size: 0.88rem;
    }
    .footer a { color: var(--primary); text-decoration: none; font-weight: 500; }
    .footer a:hover { text-decoration: underline; }
    .secure {
      margin-top: 18px; text-align: center; color: #8A97A8;
      font-size: 0.75rem; letter-spacing: 0.02em;
    }
  </style>
</head>
<body>
  <div class="shell">
    <div class="brand">
      <img src="/brand/streakbooks-logo.png" alt="StreakBooks" width="140" height="28"
           onerror="this.style.display='none'; this.nextElementSibling.style.display='inline';" />
      <span style="display:none">StreakBooks</span>
    </div>
    <main class="card">
      <h1>Authorise your plan upgrade</h1>
      <p class="lede">Confirm the new UPI AutoPay mandate securely with Razorpay. Your current plan stays active until this succeeds.</p>
      <div class="meta" aria-label="Upgrade summary">
        <div class="meta-row"><span>Plan</span><span>${escapeHtml(input.planName)}</span></div>
        <div class="meta-row"><span>Payment</span><span>Razorpay · UPI AutoPay</span></div>
      </div>
      ${testTip}
      ${paySection}
      <div class="status" id="status" data-state="waiting" role="status" aria-live="polite">
        <span class="dot" aria-hidden="true"></span>
        <span id="status-text">Waiting for mandate authorisation…</span>
      </div>
      <div class="footer">
        <a href=${escapeJs(input.cancelUrl)} id="cancel">Cancel and return to StreakBooks</a>
      </div>
    </main>
    <p class="secure">Secured by Razorpay · Entitlements update only after provider confirmation</p>
  </div>
  ${checkoutJs}
  <script>
    (function () {
      var successUrl = ${escapeJs(input.successUrl)};
      var cancelUrl = ${escapeJs(input.cancelUrl)};
      var shortUrl = ${escapeJs(input.shortUrl)};
      var statusUrl = ${escapeJs(input.statusPath)};
      var useJs = ${input.useCheckoutJs || !input.shortUrl ? "true" : "false"};
      var keyId = ${escapeJs(input.keyId)};
      var subscriptionId = ${escapeJs(input.subscriptionId)};
      var checkoutId = ${escapeJs(input.checkoutId)};
      var planName = ${escapeJs(input.planName)};
      var email = ${escapeJs(input.email)};
      var contact = ${escapeJs(input.contact)};
      var statusEl = document.getElementById("status");
      var statusText = document.getElementById("status-text");
      var done = false;
      var payWin = null;

      function setStatus(state, message) {
        statusEl.setAttribute("data-state", state);
        statusText.textContent = message;
      }

      function goSuccess() {
        if (done) return;
        done = true;
        setStatus("ready", "Mandate confirmed — returning to StreakBooks…");
        try { if (payWin && !payWin.closed) payWin.close(); } catch (e) {}
        window.location.replace(successUrl);
      }

      async function checkReady() {
        if (done) return false;
        try {
          var res = await fetch(statusUrl, { credentials: "same-origin", cache: "no-store" });
          if (!res.ok) return false;
          var data = await res.json();
          if (data && data.ready) {
            goSuccess();
            return true;
          }
          if (data && data.status) {
            setStatus("waiting", "Razorpay status: " + data.status + " — waiting for confirmation…");
          }
        } catch (e) {}
        return false;
      }

      function openShortUrl(event) {
        if (event) event.preventDefault();
        // Always keep this StreakBooks tab — never navigate it away.
        payWin = window.open(shortUrl, "streakbooks_razorpay_pay");
        if (!payWin) {
          setStatus(
            "waiting",
            "Allow pop-ups for StreakBooks, then press Continue to Razorpay again. This page must stay open to bring you back.",
          );
          return;
        }
        setStatus("waiting", "Razorpay opened in a new tab. Complete UPI there — we'll bring you back.");
        payWin.focus();
      }

      function openCheckoutJs() {
        try {
          var options = {
            key: keyId,
            subscription_id: subscriptionId,
            name: "StreakBooks",
            description: planName,
            notes: { checkout_id: checkoutId },
            theme: { color: "#563d57" },
            retry: { enabled: true, max_count: 3 },
            handler: function () { goSuccess(); },
            modal: {
              confirm_close: true,
              ondismiss: function () {
                setStatus("waiting", "Checkout closed. You can try again or cancel below.");
              }
            }
          };
          var prefill = {};
          if (email) prefill.email = email;
          if (contact) prefill.contact = contact;
          if (Object.keys(prefill).length) options.prefill = prefill;
          var checkout = new Razorpay(options);
          checkout.on("payment.failed", function () {
            setStatus("waiting", "Payment failed. You can try again or cancel.");
          });
          checkout.open();
          setStatus("waiting", "Complete authorisation in the Razorpay window…");
        } catch (error) {
          setStatus(
            "waiting",
            error && error.message ? error.message : "Could not open Razorpay. Try again.",
          );
        }
      }

      var pay = document.getElementById("pay");
      var payJs = document.getElementById("pay-js");
      var recheck = document.getElementById("recheck");
      if (pay) pay.addEventListener("click", openShortUrl);
      if (payJs) payJs.addEventListener("click", function (e) { e.preventDefault(); openCheckoutJs(); });
      if (recheck) recheck.addEventListener("click", function () {
        setStatus("waiting", "Checking Razorpay…");
        void checkReady();
      });

      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") void checkReady();
      });
      window.addEventListener("focus", function () { void checkReady(); });

      var ticks = 0;
      var timer = setInterval(function () {
        if (done) { clearInterval(timer); return; }
        ticks += 1;
        if (ticks > 240) {
          clearInterval(timer);
          setStatus(
            "waiting",
            "Still waiting. Finish on Razorpay, then press “I've finished on Razorpay”, or cancel to return.",
          );
          return;
        }
        void checkReady();
      }, 2000);
    })();
  </script>
</body>
</html>`;
}

/**
 * StreakBooks-branded bridge for subscription authorisation.
 * Keeps this origin open, opens Razorpay short_url in a new tab, polls, then returns.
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
  const email = (url.searchParams.get("email") ?? "").trim().slice(0, 160);
  const contact = (url.searchParams.get("contact") ?? "").trim().replace(/\D/g, "").slice(0, 15);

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

  const statusPath = `/api/billing/razorpay/hosted/status?subscription_id=${encodeURIComponent(ids.subscriptionId)}&checkout_id=${encodeURIComponent(ids.checkoutId)}`;
  const useCheckoutJs = forceCheckoutJs || !shortUrl;

  const html = bridgeShell({
    title: `Authorise ${planName} · StreakBooks`,
    planName,
    successUrl,
    cancelUrl,
    shortUrl: forceCheckoutJs ? null : shortUrl,
    statusPath,
    isTestMode,
    keyId,
    subscriptionId: ids.subscriptionId,
    checkoutId: ids.checkoutId,
    email,
    contact,
    useCheckoutJs,
  });

  return new Response(html, { status: 200, headers: htmlHeaders });
}
