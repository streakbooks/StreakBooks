import { describe, expect, it, vi } from "vitest";
import { azureStartBlocker, readOcrProviderSettings } from "./ocr-config.server";

const credentials = {
  AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: "https://example.cognitiveservices.azure.com",
  AZURE_DOCUMENT_INTELLIGENCE_KEY: "server-api-key",
  DOCUMENT_OCR_JOB_SIGNING_KEY: "this-is-a-very-long-signing-secret-with-entropy",
};

describe("OCR provider configuration", () => {
  it("defaults to local PaddleOCR capture with no settings at all", () => {
    const settings = readOcrProviderSettings({});
    expect(settings.defaultProvider).toBe("paddle");
    expect(settings.configErrors).toEqual([]);
    expect(settings.azure).toMatchObject({ enabled: false, ready: false });
  });

  it("never selects Azure just because Azure credentials exist", () => {
    const settings = readOcrProviderSettings({ ...credentials });
    expect(settings.defaultProvider).toBe("paddle");
    expect(settings.azure.enabled).toBe(false);
    expect(settings.azure.ready).toBe(false);
    expect(azureStartBlocker(settings, true)).toMatch(/not enabled/);
    const explicitPaddle = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_PROVIDER: "paddle",
    });
    expect(explicitPaddle.azure.enabled).toBe(false);
  });

  it("offers Azure only when explicitly enabled, and keeps local as the default", () => {
    const settings = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_PROVIDER: "paddle",
      DOCUMENT_OCR_AZURE_ENABLED: "true",
    });
    expect(settings.defaultProvider).toBe("paddle");
    expect(settings.azure).toEqual({
      enabled: true,
      ready: true,
      missing: [],
      limits: { tier: "standard", maxPages: 3, maxBytes: 8 * 1024 * 1024 },
    });
    expect(azureStartBlocker(settings, true)).toBeNull();
  });

  it("lets an administrator make Azure the default provider explicitly", () => {
    const settings = readOcrProviderSettings({ ...credentials, DOCUMENT_OCR_PROVIDER: "Azure" });
    expect(settings.defaultProvider).toBe("azure");
    expect(settings.azure.ready).toBe(true);
  });

  it("gives a clear error when Azure is chosen but credentials are missing", () => {
    const settings = readOcrProviderSettings({ DOCUMENT_OCR_AZURE_ENABLED: "true" });
    expect(settings.azure).toMatchObject({ enabled: true, ready: false });
    const message = azureStartBlocker(settings, true);
    expect(message).toMatch(/selected but is not configured/);
    expect(message).toContain("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT");
    expect(message).toContain("AZURE_DOCUMENT_INTELLIGENCE_KEY");
    expect(message).toContain("DOCUMENT_OCR_JOB_SIGNING_KEY");
  });

  it("rejects invalid provider values and invalid endpoints without breaking local OCR", () => {
    const badProvider = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_PROVIDER: "google",
    });
    expect(badProvider.defaultProvider).toBe("paddle");
    expect(badProvider.azure.enabled).toBe(false);
    expect(badProvider.configErrors).toEqual(["DOCUMENT_OCR_PROVIDER must be paddle or azure."]);
    expect(azureStartBlocker(badProvider, true)).toMatch(/invalid/);

    const badFlag = readOcrProviderSettings({ ...credentials, DOCUMENT_OCR_AZURE_ENABLED: "yes" });
    expect(badFlag.configErrors).toEqual(["DOCUMENT_OCR_AZURE_ENABLED must be true or false."]);
    expect(badFlag.azure.enabled).toBe(false);

    const badEndpoint = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_AZURE_ENABLED: "true",
      AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: "https://attacker.example.com",
    });
    expect(badEndpoint.azure.ready).toBe(false);
    expect(badEndpoint.azure.missing).toContain("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT");

    const shortSigningKey = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_AZURE_ENABLED: "true",
      DOCUMENT_OCR_JOB_SIGNING_KEY: "too-short",
    });
    expect(shortSigningKey.azure.ready).toBe(false);
  });

  it("requires consent after configuration checks pass", () => {
    const settings = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_AZURE_ENABLED: "true",
    });
    expect(azureStartBlocker(settings, false)).toMatch(/Confirm that this document may be sent/);
  });

  it("reads settings without any network access", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    readOcrProviderSettings({ ...credentials, DOCUMENT_OCR_AZURE_ENABLED: "true" });
    readOcrProviderSettings({});
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("Azure Free (F0) tier setting", () => {
  it("reports Free-tier limits without enabling Azure on its own", () => {
    const tierOnly = readOcrProviderSettings({
      ...credentials,
      AZURE_DOCUMENT_INTELLIGENCE_TIER: "F0",
    });
    expect(tierOnly.azure.enabled).toBe(false);
    expect(tierOnly.defaultProvider).toBe("paddle");
    expect(tierOnly.azure.limits).toMatchObject({
      tier: "F0",
      maxPages: 2,
      maxBytes: 4 * 1024 * 1024,
    });
    const enabled = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_AZURE_ENABLED: "true",
      AZURE_DOCUMENT_INTELLIGENCE_TIER: "f0",
    });
    expect(enabled.azure).toMatchObject({ enabled: true, ready: true });
    expect(enabled.azure.limits.tier).toBe("F0");
  });

  it("keeps standard limits for other tiers", () => {
    for (const tier of [undefined, "", "S0", "standard"]) {
      const settings = readOcrProviderSettings({
        ...credentials,
        DOCUMENT_OCR_AZURE_ENABLED: "true",
        ...(tier === undefined ? {} : { AZURE_DOCUMENT_INTELLIGENCE_TIER: tier }),
      });
      expect(settings.azure.limits).toMatchObject({ tier: "standard", maxPages: 3 });
      expect(settings.configErrors).toEqual([]);
    }
  });

  it("turns Azure off on an invalid tier but leaves local OCR as the default", () => {
    const settings = readOcrProviderSettings({
      ...credentials,
      DOCUMENT_OCR_PROVIDER: "azure",
      AZURE_DOCUMENT_INTELLIGENCE_TIER: "premium",
    });
    expect(settings.configErrors).toEqual([
      "AZURE_DOCUMENT_INTELLIGENCE_TIER must be F0, S0 or empty.",
    ]);
    expect(settings.azure.enabled).toBe(false);
    expect(settings.defaultProvider).toBe("paddle");
    expect(azureStartBlocker(settings, true)).toMatch(/OCR settings are invalid/);
  });
});
