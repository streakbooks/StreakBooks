/**
 * A missing mail provider pauses delivery, but does not mean the worker runtime is unhealthy.
 * The settings and delivery-status surfaces report configured: false separately.
 */
export function createEmailProviderUnavailableResponse(): Response {
  return new Response(
    JSON.stringify({
      configured: false,
      status: "paused",
      reason: "email_provider_not_configured",
      processed: 0,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}
