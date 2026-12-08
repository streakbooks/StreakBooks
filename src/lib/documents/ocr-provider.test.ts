import { describe, expect, it, vi } from "vitest";
import {
  AZURE_OCR_F0_LIMITS,
  AZURE_OCR_STANDARD_LIMITS,
  azureFailureMessage,
  azureFileLimitProblem,
  checkAzureInvoiceOcr,
  checkAzureOcr,
  readAzureOcrTier,
  readOcrConfig,
  signOcrJob,
  submitAzureInvoiceOcr,
  submitAzureOcr,
  verifyOcrJob,
} from "./ocr-provider.server";

const cfg = {
  configured: true as const,
  endpoint: "https://testing.cognitiveservices.azure.com",
  apiKey: "server-api-key",
  signingKey: "this-is-a-very-long-signing-secret-with-entropy",
};
const companyId = "123e4567-e89b-12d3-a456-426614174000";
const attachmentId = "123e4567-e89b-12d3-a456-426614174001";
const userId = "123e4567-e89b-12d3-a456-426614174002";
const resultId = "123e4567-e89b-12d3-a456-426614174003";

describe("Files OCR secure provider", () => {
  it("requires valid restricted Azure endpoint and server secrets", () => {
    expect(readOcrConfig({}).configured).toBe(false);
    expect(
      readOcrConfig({
        AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: "http://example.com",
        AZURE_DOCUMENT_INTELLIGENCE_KEY: "secret",
        DOCUMENT_OCR_JOB_SIGNING_KEY: cfg.signingKey,
      }).configured,
    ).toBe(false);
    expect(
      readOcrConfig({
        AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: "https://x.cognitiveservices.azure.com",
        AZURE_DOCUMENT_INTELLIGENCE_KEY: cfg.apiKey,
        DOCUMENT_OCR_JOB_SIGNING_KEY: cfg.signingKey,
      }),
    ).toEqual({
      ...cfgEndpoint("https://x.cognitiveservices.azure.com"),
      limits: AZURE_OCR_STANDARD_LIMITS,
    });
  });

  it("submits base64Source and returns only a validated result UUID", async () => {
    const mock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain("prebuilt-invoice:analyze");
      expect(url).toContain("pages=1-3");
      expect((init?.headers as Record<string, string>)["Ocp-Apim-Subscription-Key"]).toBe(
        cfg.apiKey,
      );
      expect(JSON.parse(String(init?.body)).base64Source).toBe("AQID");
      return new Response(null, {
        status: 202,
        headers: {
          "operation-location": `${cfg.endpoint}/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/${resultId}?api-version=2024-11-30`,
        },
      });
    });
    expect(
      await submitAzureInvoiceOcr(cfg, new Uint8Array([1, 2, 3]), mock as unknown as typeof fetch),
    ).toBe(resultId);
  });

  it("rejects OCR provider redirect or operation URL pointing to another host", async () => {
    const evil = async () =>
      new Response(null, {
        status: 202,
        headers: {
          "operation-location": `https://attacker.example/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/${resultId}?api-version=2024-11-30`,
        },
      });
    await expect(
      submitAzureInvoiceOcr(cfg, new Uint8Array([1]), evil as typeof fetch),
    ).rejects.toThrow("Unexpected OCR result location");
  });

  it("cryptographically binds result token to user, company, file and expiry", () => {
    const claims = {
      userId,
      companyId,
      attachmentId,
      resultId,
      issuedAt: 1_800_000_000_000,
    };
    const token = signOcrJob(cfg, claims);
    expect(
      verifyOcrJob(cfg, token, { companyId, userId, attachmentId }, claims.issuedAt + 1000),
    ).toEqual(claims);
    expect(() =>
      verifyOcrJob(
        cfg,
        token,
        {
          companyId,
          attachmentId,
          userId: "123e4567-e89b-12d3-a456-426614174005",
        },
        claims.issuedAt + 1000,
      ),
    ).toThrow("Invalid or expired");
    expect(() =>
      verifyOcrJob(
        cfg,
        token,
        { companyId, attachmentId, userId },
        claims.issuedAt + 46 * 60 * 1000,
      ),
    ).toThrow("Invalid or expired");
    const tampered = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    expect(() =>
      verifyOcrJob(
        cfg,
        tampered,
        {
          companyId,
          attachmentId,
          userId,
        },
        claims.issuedAt + 1000,
      ),
    ).toThrow("Invalid or expired");
  });

  it("polls running and completed results without returning OCR raw text", async () => {
    const mock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.method).toBe("GET");
      return Response.json({
        status: "succeeded",
        analyzeResult: {
          content: "PRIVATE RAW DOCUMENT TEXT SHOULD NOT LEAVE SERVER",
          pages: [
            {
              pageNumber: 1,
              width: 8.5,
              height: 11,
              lines: [
                { content: "TAX INVOICE", confidence: 0.99, polygon: [0, 0, 4, 0, 4, 1, 0, 1] },
                {
                  content: "Supplier: Harbor Supply",
                  confidence: 0.91,
                  polygon: [0, 1, 4, 1, 4, 2, 0, 2],
                },
                { content: "Invoice No: INV-9", confidence: 0.95 },
                { content: "Invoice Date: 2026-12-01", confidence: 0.93 },
                { content: "Currency: USD", confidence: 0.98 },
                { content: "Total due: $10.00", confidence: 0.92 },
              ],
            },
          ],
          documents: [
            {
              fields: {
                VendorName: { valueString: "Vendor" },
                InvoiceTotal: { valueCurrency: { amount: 10, currencyCode: "USD" } },
              },
            },
          ],
        },
      });
    });
    const result = await checkAzureInvoiceOcr(cfg, resultId, mock as unknown as typeof fetch);
    expect(result).toMatchObject({
      status: "completed",
      suggestions: { supplierName: "Vendor", totalMinor: 1000 },
      accountingExtraction: {
        kind: { value: "bill" },
        supplier: { value: "Harbor Supply" },
        reference: { value: "INV-9" },
        issueDate: { value: "2026-12-01" },
        total: { value: { minor: 1000, currency: "USD" } },
      },
    });
    if (result.status !== "completed") throw new Error("expected a completed OCR result");
    expect(result.accountingExtraction.total?.evidence[0]).toMatchObject({
      page: 1,
      text: "Total due: $10.00",
      engineIds: ["azure-document-intelligence"],
    });
    expect(result.accountingExtraction.supplier?.evidence[0]?.region?.polygon).toHaveLength(4);
    expect(JSON.stringify(result)).not.toContain("PRIVATE RAW DOCUMENT TEXT");
    const waiting = async () => Response.json({ status: "running" });
    expect(await checkAzureInvoiceOcr(cfg, resultId, waiting as typeof fetch)).toEqual({
      status: "pending",
    });
  });

  it("rejects large or corrupt provider responses", async () => {
    const large = async () =>
      new Response("{}", {
        headers: { "content-length": "4000001" },
      });
    await expect(checkAzureInvoiceOcr(cfg, resultId, large as typeof fetch)).rejects.toThrow(
      "exceeded",
    );
    const corrupt = async () => new Response("not-json");
    await expect(checkAzureInvoiceOcr(cfg, resultId, corrupt as typeof fetch)).rejects.toThrow(
      "invalid JSON",
    );
  });
});

const operation = (model: string) =>
  `${cfg.endpoint}/documentintelligence/documentModels/${model}/analyzeResults/${resultId}?api-version=2024-11-30`;

describe("Azure models, transient errors and normalisation", () => {
  it("submits receipts and general documents to their own models and binds the token to the model", async () => {
    for (const [kind, model] of [
      ["receipt", "prebuilt-receipt"],
      ["layout", "prebuilt-layout"],
    ] as const) {
      const mock = vi.fn(async (url: string) => {
        expect(url).toContain(`${model}:analyze`);
        expect(url).toContain("api-version=2024-11-30");
        return new Response(null, {
          status: 202,
          headers: { "operation-location": operation(model), "retry-after": "3" },
        });
      });
      expect(
        await submitAzureOcr(cfg, new Uint8Array([1]), kind, mock as unknown as typeof fetch),
      ).toEqual({ resultId, retryAfterSeconds: 3 });
    }
    // A result location for a different model than the one requested is rejected.
    const mismatch = async () =>
      new Response(null, {
        status: 202,
        headers: { "operation-location": operation("prebuilt-invoice") },
      });
    await expect(
      submitAzureOcr(cfg, new Uint8Array([1]), "receipt", mismatch as typeof fetch),
    ).rejects.toThrow("Unexpected OCR result location");
    const claims = {
      userId,
      companyId,
      attachmentId,
      resultId,
      issuedAt: 1_800_000_000_000,
      model: "receipt" as const,
    };
    const token = signOcrJob(cfg, claims);
    expect(
      verifyOcrJob(cfg, token, { companyId, userId, attachmentId }, claims.issuedAt + 1000).model,
    ).toBe("receipt");
    const forged = signOcrJob(cfg, { ...claims, model: "custom-model" as never });
    expect(() =>
      verifyOcrJob(cfg, forged, { companyId, userId, attachmentId }, claims.issuedAt + 1000),
    ).toThrow("Invalid or expired");
  });

  it("explains provider failures without exposing secrets, and never retries a submission", async () => {
    for (const status of [401, 403, 429, 400, 500, 503]) {
      const mock = vi.fn(
        async () =>
          new Response("detail with server-api-key", { status, headers: { "retry-after": "7" } }),
      );
      const error = await submitAzureOcr(
        cfg,
        new Uint8Array([1]),
        "invoice",
        mock as unknown as typeof fetch,
      ).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(azureFailureMessage(status, 7));
      expect((error as Error).message).not.toContain("server-api-key");
      expect(mock).toHaveBeenCalledTimes(1);
    }
    expect(azureFailureMessage(429, 7)).toContain("about 7 seconds");
    const timeout = async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    };
    await expect(
      submitAzureOcr(cfg, new Uint8Array([1]), "invoice", timeout as typeof fetch),
    ).rejects.toThrow("did not respond in time");
  });

  it("treats rate limits, outages and timeouts while polling as still processing", async () => {
    const limited = async () =>
      new Response(null, { status: 429, headers: { "retry-after": "12" } });
    expect(await checkAzureOcr(cfg, resultId, "invoice", limited as typeof fetch)).toEqual({
      status: "pending",
      retryAfterSeconds: 12,
    });
    const outage = async () => new Response(null, { status: 503 });
    expect(await checkAzureOcr(cfg, resultId, "invoice", outage as typeof fetch)).toMatchObject({
      status: "pending",
    });
    const timeout = async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    };
    expect(await checkAzureOcr(cfg, resultId, "invoice", timeout as typeof fetch)).toMatchObject({
      status: "pending",
    });
    const expired = async () => new Response(null, { status: 404 });
    expect(await checkAzureOcr(cfg, resultId, "invoice", expired as typeof fetch)).toMatchObject({
      status: "failed",
    });
    const denied = async () => new Response(null, { status: 401 });
    await expect(checkAzureOcr(cfg, resultId, "invoice", denied as typeof fetch)).rejects.toThrow(
      "credentials",
    );
  });

  it("normalises receipts, keeps confidence and evidence, and leaves missing values missing", async () => {
    const mock = vi.fn(async (url: string) => {
      expect(url).toContain("/prebuilt-receipt/analyzeResults/");
      return Response.json({
        status: "succeeded",
        analyzeResult: {
          pages: [
            {
              pageNumber: 1,
              width: 600,
              height: 900,
              lines: [
                { content: "Corner Cafe", polygon: [0, 0, 100, 0, 100, 20, 0, 20] },
                { content: "Receipt date 2026-12-02" },
                { content: "TOTAL 4.50" },
              ],
            },
          ],
          documents: [
            {
              fields: {
                MerchantName: { valueString: "Corner Cafe", confidence: 0.97 },
                TransactionDate: { valueDate: "2026-12-02", confidence: 0.9 },
                // No currency code printed: the amount must not be guessed.
                Total: { valueCurrency: { amount: 4.5 }, confidence: 0.88 },
              },
            },
          ],
        },
      });
    });
    const result = await checkAzureOcr(cfg, resultId, "receipt", mock as unknown as typeof fetch);
    if (result.status !== "completed") throw new Error("expected a completed receipt");
    expect(result.model).toBe("receipt");
    expect(result.suggestions).toEqual({
      documentType: "receipt",
      supplierName: "Corner Cafe",
      documentDate: "2026-12-02",
    });
    expect(result.suggestions.totalMinor).toBeUndefined();
    expect(result.suggestions.currencyCode).toBeUndefined();
    expect(result.confidence).toEqual({ supplierName: 0.97, documentDate: 0.9 });
    expect(result.warnings.join(" ")).toMatch(/no currency code/);
    expect(result.pageSizes).toEqual([{ width: 600, height: 900 }]);
    expect(result.accountingExtraction.engines[0]?.id).toBe("azure-document-intelligence");
  });

  it("classifies a sales invoice read by the invoice model as a sales invoice", async () => {
    const mock = async () =>
      Response.json({
        status: "succeeded",
        analyzeResult: {
          pages: [
            {
              pageNumber: 1,
              lines: [
                { content: "SALES INVOICE" },
                { content: "Bill to: Riverside Studio" },
                { content: "Invoice No: S-104" },
                { content: "Invoice Date: 2026-12-03" },
                { content: "Currency: GBP" },
                { content: "Total: £120.00" },
              ],
            },
          ],
          documents: [
            {
              fields: {
                CustomerName: { valueString: "Riverside Studio" },
                InvoiceId: { valueString: "S-104", confidence: 0.94 },
                InvoiceTotal: {
                  valueCurrency: { amount: 120, currencyCode: "GBP" },
                  confidence: 0.9,
                },
              },
            },
          ],
        },
      });
    const result = await checkAzureOcr(cfg, resultId, "invoice", mock as typeof fetch);
    if (result.status !== "completed") throw new Error("expected a completed invoice");
    expect(result.accountingExtraction.kind.value).toBe("sales_invoice");
    expect(result.suggestions.documentType).toBe("invoice");
    expect(result.suggestions.totalMinor).toBe(12000);
  });

  it("derives general-document suggestions from the shared engine and flags bank statements", async () => {
    const mock = async () =>
      Response.json({
        status: "succeeded",
        analyzeResult: {
          pages: [
            {
              pageNumber: 1,
              lines: [
                { content: "BANK STATEMENT" },
                { content: "Account number 12345678" },
                { content: "Opening balance 100.00" },
                { content: "Closing balance 80.00" },
              ],
            },
          ],
        },
      });
    const result = await checkAzureOcr(cfg, resultId, "layout", mock as typeof fetch);
    if (result.status !== "completed") throw new Error("expected a completed layout result");
    expect(result.model).toBe("layout");
    expect(result.accountingExtraction.kind.value).toBe("bank_statement");
    expect(result.warnings[0]).toMatch(/bank statement workflow/);
    expect(result.suggestions.totalMinor).toBeUndefined();
  });
});

function cfgEndpoint(endpoint: string) {
  return { ...cfg, endpoint };
}

describe("Azure tier limits (AZURE_DOCUMENT_INTELLIGENCE_TIER)", () => {
  const env = {
    AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: cfg.endpoint,
    AZURE_DOCUMENT_INTELLIGENCE_KEY: cfg.apiKey,
    DOCUMENT_OCR_JOB_SIGNING_KEY: cfg.signingKey,
  };
  const accepted = () =>
    new Response(null, {
      status: 202,
      headers: {
        "operation-location": `${cfg.endpoint}/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/${resultId}?api-version=2024-11-30`,
      },
    });

  it("uses the standard limits unless the Free tier is configured", () => {
    expect(readAzureOcrTier(undefined).limits).toEqual(AZURE_OCR_STANDARD_LIMITS);
    expect(readAzureOcrTier("S0").limits).toEqual(AZURE_OCR_STANDARD_LIMITS);
    expect(readAzureOcrTier(" f0 ").limits).toEqual(AZURE_OCR_F0_LIMITS);
    expect(AZURE_OCR_F0_LIMITS).toMatchObject({ maxPages: 2, maxBytes: 4 * 1024 * 1024 });
    expect(AZURE_OCR_STANDARD_LIMITS).toMatchObject({ maxPages: 3, maxBytes: 8 * 1024 * 1024 });
    expect(readAzureOcrTier("free").error).toMatch(/must be F0, S0 or empty/);
    const ready = readOcrConfig({ ...env, AZURE_DOCUMENT_INTELLIGENCE_TIER: "F0" });
    expect(ready.configured && ready.limits).toEqual(AZURE_OCR_F0_LIMITS);
  });

  it("requests only the tier's pages from Azure", async () => {
    const free = vi.fn(async () => accepted());
    await submitAzureOcr(
      { ...cfg, limits: AZURE_OCR_F0_LIMITS },
      new Uint8Array([1]),
      "invoice",
      free as unknown as typeof fetch,
    );
    expect(String((free.mock.calls[0] as unknown[])[0])).toContain("&pages=1-2");
    const standard = vi.fn(async () => accepted());
    await submitAzureOcr(cfg, new Uint8Array([1]), "invoice", standard as unknown as typeof fetch);
    expect(String((standard.mock.calls[0] as unknown[])[0])).toContain("&pages=1-3");
  });

  it("refuses files over the Free tier size before contacting Azure, but not on other tiers", async () => {
    const mock = vi.fn(async () => accepted());
    const fiveMb = new Uint8Array(5 * 1024 * 1024);
    await expect(
      submitAzureOcr(
        { ...cfg, limits: AZURE_OCR_F0_LIMITS },
        fiveMb,
        "invoice",
        mock as unknown as typeof fetch,
      ),
    ).rejects.toThrow("The Azure Free (F0) tier accepts files up to 4 MB");
    expect(mock).not.toHaveBeenCalled();
    await submitAzureOcr(cfg, fiveMb, "invoice", mock as unknown as typeof fetch);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(azureFileLimitProblem(4 * 1024 * 1024, AZURE_OCR_F0_LIMITS)).toBeNull();
  });
});
