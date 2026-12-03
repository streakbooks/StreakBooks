import { describe, expect, it } from "vitest";
import { createEmailProviderUnavailableResponse } from "./reporting-worker-response";

describe("reporting worker unavailable provider response", () => {
  it("reports a healthy paused worker without implying email is configured", async () => {
    const response = createEmailProviderUnavailableResponse();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual({
      configured: false,
      status: "paused",
      reason: "email_provider_not_configured",
      processed: 0,
    });
  });
});
