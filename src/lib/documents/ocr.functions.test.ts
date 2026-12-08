import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate: (input: unknown) => unknown = (input) => input;
    const chain = {
      middleware() {
        return chain;
      },
      validator(fn: (input: unknown) => unknown) {
        validate = fn;
        return chain;
      },
      handler(fn: (args: { data: unknown; context: unknown }) => Promise<unknown>) {
        return async (args: { data: unknown; context: unknown }) =>
          fn({ ...args, data: validate(args.data) });
      },
    };
    return chain;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/documents/attachments.functions", () => ({ assertEntityAccess: vi.fn() }));

import { assertEntityAccess as assertEntityAccessImport } from "@/lib/documents/attachments.functions";
import { signOcrJob } from "./ocr-provider.server";
import { checkDocumentOcr, getDocumentOcrAvailability, startDocumentOcr } from "./ocr.functions";

const assertEntityAccess = assertEntityAccessImport as unknown as ReturnType<typeof vi.fn>;
const companyId = "11111111-1111-4111-8111-111111111111";
const otherCompanyId = "22222222-2222-4222-8222-222222222222";
const attachmentId = "33333333-3333-4333-8333-333333333333";
const userId = "44444444-4444-4444-8444-444444444444";
const resultId = "55555555-5555-4555-8555-555555555555";
const azureEnv = {
  DOCUMENT_OCR_AZURE_ENABLED: "true",
  AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: "https://example.cognitiveservices.azure.com",
  AZURE_DOCUMENT_INTELLIGENCE_KEY: "server-api-key-never-returned",
  DOCUMENT_OCR_JOB_SIGNING_KEY: "this-is-a-very-long-signing-secret-with-entropy",
};
const ENV_KEYS = ["DOCUMENT_OCR_PROVIDER", ...Object.keys(azureEnv)];

type Row = Record<string, unknown> | null;
function supabaseFor(rows: { attachment?: Row; review?: Row; bytes?: number }) {
  const rpc = vi.fn(async () => ({ data: null, error: null }));
  const tables: string[] = [];
  const filters: Array<[string, unknown]> = [];
  const from = (table: string) => {
    tables.push(table);
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      is: () => query,
      maybeSingle: async () => ({
        data: table === "document_attachments" ? (rows.attachment ?? null) : (rows.review ?? null),
        error: null,
      }),
    };
    return query;
  };
  const size = rows.bytes ?? 3;
  const storage = {
    from: () => ({
      download: async () => ({ data: new Blob([new Uint8Array(size)]), error: null }),
    }),
  };
  return { supabase: { from, storage, rpc }, rpc, tables, filters };
}
const attachment = {
  id: attachmentId,
  entity_type: "company",
  file_name: "bill.pdf",
  storage_path: `${companyId}/company/${companyId}/bill.pdf`,
  storage_bucket: "company-documents",
  size_bytes: 3,
  content_type: "application/pdf",
};
const review = { status: "needs_review", document_type: "bill" };

function useEnv(values: Record<string, string>) {
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, values);
}

describe("OCR server functions", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    assertEntityAccess.mockReset();
    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("Unexpected network call");
    });
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    for (const key of ENV_KEYS) delete process.env[key];
  });

  it("reports local OCR as the default without Azure settings, without network calls", async () => {
    useEnv({});
    const { supabase } = supabaseFor({});
    const result = await getDocumentOcrAvailability({
      data: { companyId },
      context: { supabase, userId },
    } as never);
    expect(result).toMatchObject({
      defaultProvider: "paddle",
      configErrors: [],
      local: { available: true },
      azure: { enabled: false, configured: false, missing: [] },
    });
    expect(assertEntityAccess).toHaveBeenCalledWith(supabase, companyId, "company", "manage");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never returns Azure secrets from the availability check", async () => {
    useEnv(azureEnv);
    const { supabase } = supabaseFor({});
    const result = await getDocumentOcrAvailability({
      data: { companyId },
      context: { supabase, userId },
    } as never);
    const json = JSON.stringify(result);
    expect(json).not.toContain(azureEnv.AZURE_DOCUMENT_INTELLIGENCE_KEY);
    expect(json).not.toContain(azureEnv.DOCUMENT_OCR_JOB_SIGNING_KEY);
    expect(json).not.toContain(azureEnv.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT);
    expect(result.azure).toMatchObject({ enabled: true, configured: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses Azure when it is not enabled, even with credentials present", async () => {
    const { DOCUMENT_OCR_AZURE_ENABLED: _enabled, ...credentialsOnly } = azureEnv;
    useEnv(credentialsOnly);
    const { supabase, tables } = supabaseFor({ attachment, review });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow(/not enabled/);
    expect(tables).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("gives a clear configuration error when Azure is selected but not configured", async () => {
    useEnv({ DOCUMENT_OCR_AZURE_ENABLED: "true" });
    const { supabase } = supabaseFor({ attachment, review });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow(/selected but is not configured.*AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("requires explicit consent before any document leaves the server", async () => {
    useEnv(azureEnv);
    const { supabase, tables } = supabaseFor({ attachment, review });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: false },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow(/Confirm that this document may be sent/);
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: "yes" },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow(/Confirm/);
    expect(tables).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("requires the company document MANAGE permission before anything else", async () => {
    useEnv(azureEnv);
    assertEntityAccess.mockRejectedValue(new Error("Permission denied"));
    const { supabase } = supabaseFor({ attachment, review });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow("Permission denied");
    expect(assertEntityAccess).toHaveBeenCalledWith(supabase, companyId, "company", "manage");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects another company's document and files outside the private company folder", async () => {
    useEnv(azureEnv);
    const missing = supabaseFor({ attachment: null, review });
    await expect(
      startDocumentOcr({
        data: { companyId: otherCompanyId, attachmentId, consent: true },
        context: { supabase: missing.supabase, userId },
      } as never),
    ).rejects.toThrow("Document not found or access denied.");
    expect(missing.filters).toContainEqual(["company_id", otherCompanyId]);

    const foreignPath = supabaseFor({
      attachment: {
        ...attachment,
        storage_path: `${otherCompanyId}/company/${otherCompanyId}/x.pdf`,
      },
      review,
    });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true },
        context: { supabase: foreignPath.supabase, userId },
      } as never),
    ).rejects.toThrow("private uploaded document");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("validates MIME type, size and model before sending", async () => {
    useEnv(azureEnv);
    const wrongType = supabaseFor({
      attachment: { ...attachment, file_name: "bill.docx", content_type: "application/msword" },
      review,
    });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true },
        context: { supabase: wrongType.supabase, userId },
      } as never),
    ).rejects.toThrow("PDF, PNG and JPEG");
    const tooLarge = supabaseFor({
      attachment: { ...attachment, size_bytes: 9 * 1024 * 1024 },
      review,
    });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true },
        context: { supabase: tooLarge.supabase, userId },
      } as never),
    ).rejects.toThrow("8 MB");
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true, model: "prebuilt-custom" },
        context: { supabase: tooLarge.supabase, userId },
      } as never),
    ).rejects.toThrow("Choose invoice, receipt or general document");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps statements out of Azure", async () => {
    useEnv(azureEnv);
    const { supabase } = supabaseFor({
      attachment,
      review: { status: "needs_review", document_type: "statement" },
    });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow(/Statements are not sent to Azure/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends a consented, eligible document to the chosen model and audits it", async () => {
    useEnv(azureEnv);
    fetchSpy.mockImplementation(async (url: string | URL | Request) => {
      expect(String(url)).toContain("prebuilt-receipt:analyze");
      return new Response(null, {
        status: 202,
        headers: {
          "operation-location": `${azureEnv.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT}/documentintelligence/documentModels/prebuilt-receipt/analyzeResults/${resultId}?api-version=2024-11-30`,
        },
      });
    });
    const { supabase, rpc } = supabaseFor({ attachment, review });
    const result = await startDocumentOcr({
      data: { companyId, attachmentId, consent: true, model: "receipt" },
      context: { supabase, userId },
    } as never);
    expect(result).toMatchObject({ provider: "azure-document-intelligence", model: "receipt" });
    expect(JSON.stringify(result)).not.toContain(azureEnv.AZURE_DOCUMENT_INTELLIGENCE_KEY);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "record_app_audit_event",
      expect.objectContaining({
        _action: "document.ocr.start",
        _details: expect.objectContaining({ model: "prebuilt-receipt", consent: true }),
      }),
    );
  });

  it("rejects modified, foreign or expired job tokens before contacting Azure", async () => {
    useEnv(azureEnv);
    const config = {
      configured: true as const,
      endpoint: azureEnv.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT,
      apiKey: azureEnv.AZURE_DOCUMENT_INTELLIGENCE_KEY,
      signingKey: azureEnv.DOCUMENT_OCR_JOB_SIGNING_KEY,
    };
    const { supabase } = supabaseFor({ attachment, review });
    const valid = signOcrJob(config, {
      companyId,
      attachmentId,
      userId,
      resultId,
      issuedAt: Date.now(),
    });
    const tampered = valid.slice(0, -2) + (valid.endsWith("AA") ? "BB" : "AA");
    const otherUser = signOcrJob(config, {
      companyId,
      attachmentId,
      userId: "66666666-6666-4666-8666-666666666666",
      resultId,
      issuedAt: Date.now(),
    });
    const expired = signOcrJob(config, {
      companyId,
      attachmentId,
      userId,
      resultId,
      issuedAt: Date.now() - 46 * 60 * 1000,
    });
    for (const jobToken of [tampered, otherUser, expired]) {
      await expect(
        checkDocumentOcr({
          data: { companyId, attachmentId, jobToken },
          context: { supabase, userId },
        } as never),
      ).rejects.toThrow("Invalid or expired");
    }
    await expect(
      checkDocumentOcr({
        data: { companyId: otherCompanyId, attachmentId, jobToken: valid },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow("Invalid or expired");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
