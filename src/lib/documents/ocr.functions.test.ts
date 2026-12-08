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
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: vi.fn(async () => ({ data: "99999999-9999-4999-8999-999999999999", error: null })),
  },
}));

import { assertEntityAccess as assertEntityAccessImport } from "@/lib/documents/attachments.functions";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { signOcrJob } from "./ocr-provider.server";
import {
  checkDocumentOcr,
  getDocumentOcrAvailability,
  getDocumentOcrProvenance,
  recordLocalDocumentOcr,
  startDocumentOcr,
} from "./ocr.functions";

const assertEntityAccess = assertEntityAccessImport as unknown as ReturnType<typeof vi.fn>;
const adminRpc = supabaseAdmin.rpc as unknown as ReturnType<typeof vi.fn>;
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
const ENV_KEYS = [
  "DOCUMENT_OCR_PROVIDER",
  "AZURE_DOCUMENT_INTELLIGENCE_TIER",
  ...Object.keys(azureEnv),
];

type Row = Record<string, unknown> | null;
function supabaseFor(rows: {
  attachment?: Row;
  review?: Row;
  bytes?: number;
  content?: Uint8Array;
  run?: Row;
  runError?: { code: string; message: string };
}) {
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
      order: () => query,
      limit: () => query,
      maybeSingle: async () =>
        table === "document_ocr_runs"
          ? { data: rows.run ?? null, error: rows.runError ?? null }
          : {
              data:
                table === "document_attachments"
                  ? (rows.attachment ?? null)
                  : (rows.review ?? null),
              error: null,
            },
    };
    return query;
  };
  const size = rows.bytes ?? 3;
  const download = vi.fn(async () => ({
    data: new Blob([(rows.content ?? new Uint8Array(size)) as BlobPart]),
    error: null,
  }));
  const storage = { from: () => ({ download }) };
  return { supabase: { from, storage, rpc }, rpc, tables, filters, download };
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
    adminRpc.mockClear();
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

  it("reports Free (F0) tier limits to the review screen", async () => {
    useEnv({ ...azureEnv, AZURE_DOCUMENT_INTELLIGENCE_TIER: "F0" });
    const { supabase } = supabaseFor({});
    const result = await getDocumentOcrAvailability({
      data: { companyId },
      context: { supabase, userId },
    } as never);
    expect(result.azure).toMatchObject({ tier: "F0", pageLimit: 2, fileLimitMB: 4 });
    useEnv(azureEnv);
    const standard = await getDocumentOcrAvailability({
      data: { companyId },
      context: { supabase, userId },
    } as never);
    expect(standard.azure).toMatchObject({ tier: "standard", pageLimit: 3, fileLimitMB: 8 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses files over the Free tier limit before downloading or sending them", async () => {
    useEnv({ ...azureEnv, AZURE_DOCUMENT_INTELLIGENCE_TIER: "F0" });
    const size = 5 * 1024 * 1024;
    const { supabase, download, rpc } = supabaseFor({
      attachment: { ...attachment, size_bytes: size },
      review,
      bytes: size,
    });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true, model: "invoice" },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow("Azure Free (F0) tier accepts files up to 4 MB");
    expect(download).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("asks Azure for the first 2 pages only on the Free tier and audits the tier", async () => {
    useEnv({ ...azureEnv, AZURE_DOCUMENT_INTELLIGENCE_TIER: "F0" });
    fetchSpy.mockImplementation(async (url: string | URL | Request) => {
      expect(String(url)).toContain("prebuilt-invoice:analyze");
      expect(String(url)).toContain("&pages=1-2");
      return new Response(null, {
        status: 202,
        headers: {
          "operation-location": `${azureEnv.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT}/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/${resultId}?api-version=2024-11-30`,
        },
      });
    });
    const { supabase, rpc } = supabaseFor({ attachment, review });
    await startDocumentOcr({
      data: { companyId, attachmentId, consent: true, model: "invoice" },
      context: { supabase, userId },
    } as never);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(
      "record_app_audit_event",
      expect.objectContaining({
        _action: "document.ocr.start",
        _details: expect.objectContaining({ pages: "1-2", tier: "F0" }),
      }),
    );
  });

  it("records Azure as the processing provider when a mocked extraction completes", async () => {
    useEnv(azureEnv);
    const config = {
      configured: true as const,
      endpoint: azureEnv.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT,
      apiKey: azureEnv.AZURE_DOCUMENT_INTELLIGENCE_KEY,
      signingKey: azureEnv.DOCUMENT_OCR_JOB_SIGNING_KEY,
    };
    const jobToken = signOcrJob(config, {
      companyId,
      attachmentId,
      userId,
      resultId,
      issuedAt: Date.now(),
      model: "invoice",
    });
    fetchSpy.mockImplementation(async () =>
      Response.json({
        status: "succeeded",
        analyzeResult: {
          content: "PRIVATE RAW DOCUMENT TEXT",
          pages: [{ pageNumber: 1, width: 8.5, height: 11, lines: [] }],
          documents: [{ fields: { VendorName: { valueString: "Vendor" } } }],
        },
      }),
    );
    const { supabase, rpc } = supabaseFor({ attachment, review });
    const result = await checkDocumentOcr({
      data: { companyId, attachmentId, jobToken },
      context: { supabase, userId },
    } as never);
    expect(result.status).toBe("completed");
    // Only the server (service role) records Azure runs, keyed by the Azure result id.
    expect(adminRpc).toHaveBeenCalledWith("record_azure_document_ocr_run", {
      _company_id: companyId,
      _attachment_id: attachmentId,
      _engine: "prebuilt-invoice",
      _source_ref: resultId,
      _actor_user_id: userId,
    });
    expect(rpc).not.toHaveBeenCalledWith("record_local_document_ocr_run", expect.anything());
    expect(rpc).toHaveBeenCalledWith(
      "record_app_audit_event",
      expect.objectContaining({ _action: "document.ocr.completed" }),
    );
    for (const [, args] of [...rpc.mock.calls, ...adminRpc.mock.calls] as unknown as Array<
      [string, unknown]
    >)
      expect(JSON.stringify(args)).not.toContain("PRIVATE RAW DOCUMENT TEXT");

    // Checking the same finished job again records and audits nothing new.
    adminRpc.mockResolvedValueOnce({ data: null, error: null });
    rpc.mockClear();
    await checkDocumentOcr({
      data: { companyId, attachmentId, jobToken },
      context: { supabase, userId },
    } as never);
    expect(rpc).not.toHaveBeenCalledWith("record_app_audit_event", expect.anything());
  });

  it("records a local OCR run with provider and engines only, without Azure settings or calls", async () => {
    useEnv({});
    const { supabase, rpc } = supabaseFor({ attachment, review });
    const result = await recordLocalDocumentOcr({
      data: {
        companyId,
        attachmentId,
        engines: ["streakbooks-local-tesseract-eng", "streakbooks-local-paddleocr-ppocrv5"],
      },
      context: { supabase, userId },
    } as never);
    expect(result).toEqual({ recorded: true });
    expect(assertEntityAccess).toHaveBeenCalledWith(supabase, companyId, "company", "manage");
    expect(rpc).toHaveBeenCalledWith("record_local_document_ocr_run", {
      _company_id: companyId,
      _attachment_id: attachmentId,
      _engine: "streakbooks-local-paddleocr-ppocrv5+streakbooks-local-tesseract-eng",
    });
    expect(adminRpc).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("record_app_audit_event", {
      _company_id: companyId,
      _action: "document.ocr.local.completed",
      _entity_type: "company",
      _entity_id: companyId,
      _details: {
        provider: "local",
        attachment_id: attachmentId,
        engines: ["streakbooks-local-paddleocr-ppocrv5", "streakbooks-local-tesseract-eng"],
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses unknown engines or text in place of an engine before touching the database", async () => {
    useEnv({});
    const { supabase, rpc } = supabaseFor({ attachment, review });
    for (const engines of [
      [],
      ["Total due 1,234.00 ACME Ltd"],
      ["azure"],
      "paddle",
      Array(5).fill("streakbooks-local-pdfjs-text"),
    ])
      await expect(
        recordLocalDocumentOcr({
          data: { companyId, attachmentId, engines },
          context: { supabase, userId },
        } as never),
      ).rejects.toThrow(/local OCR engine/);
    expect(assertEntityAccess).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not record local runs for users without MANAGE or for another company's file", async () => {
    useEnv({});
    assertEntityAccess.mockRejectedValueOnce(new Error("Permission denied"));
    const denied = supabaseFor({ attachment, review });
    await expect(
      recordLocalDocumentOcr({
        data: { companyId, attachmentId, engines: ["streakbooks-local-pdfjs-text"] },
        context: { supabase: denied.supabase, userId },
      } as never),
    ).rejects.toThrow("Permission denied");
    expect(denied.rpc).not.toHaveBeenCalled();
    const foreign = supabaseFor({ attachment: null, review });
    await expect(
      recordLocalDocumentOcr({
        data: { companyId, attachmentId, engines: ["streakbooks-local-pdfjs-text"] },
        context: { supabase: foreign.supabase, userId },
      } as never),
    ).rejects.toThrow("Document not found or access denied.");
    expect(foreign.rpc).not.toHaveBeenCalled();
  });

  it("returns the latest provenance to viewers and tolerates an unapplied migration", async () => {
    const { supabase, filters } = supabaseFor({
      run: { provider: "azure", engine: "prebuilt-receipt", created_at: "2026-12-08T05:00:00Z" },
    });
    const latest = await getDocumentOcrProvenance({
      data: { companyId, attachmentId },
      context: { supabase, userId },
    } as never);
    expect(latest).toEqual({
      provider: "azure",
      engine: "prebuilt-receipt",
      processedAt: "2026-12-08T05:00:00Z",
    });
    expect(assertEntityAccess).toHaveBeenCalledWith(supabase, companyId, "company", "view");
    expect(filters).toEqual(
      expect.arrayContaining([
        ["company_id", companyId],
        ["attachment_id", attachmentId],
      ]),
    );
    const missing = supabaseFor({
      runError: { code: "42P01", message: "relation does not exist" },
    });
    await expect(
      getDocumentOcrProvenance({
        data: { companyId, attachmentId },
        context: { supabase: missing.supabase, userId },
      } as never),
    ).resolves.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses PDFs longer than the Free tier page limit before sending them to Azure", async () => {
    useEnv({ ...azureEnv, AZURE_DOCUMENT_INTELLIGENCE_TIER: "F0" });
    const threePages = new TextEncoder().encode(
      "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
        "2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >> endobj\n%%EOF",
    );
    const { supabase, rpc } = supabaseFor({
      attachment: { ...attachment, size_bytes: threePages.byteLength },
      review,
      content: threePages,
    });
    await expect(
      startDocumentOcr({
        data: { companyId, attachmentId, consent: true, model: "invoice" },
        context: { supabase, userId },
      } as never),
    ).rejects.toThrow(
      "This PDF has 3 pages. The Azure Free (F0) tier reads only the first 2 pages",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});
