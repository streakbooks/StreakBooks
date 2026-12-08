import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertUuid } from "@/lib/company-validation";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import { COMPANY_DOCUMENTS_BUCKET } from "@/lib/documents/attachments";
import { isOcrDocument, OCR_MAX_FILE_BYTES } from "@/lib/documents/ocr-model";
import { countPdfPages } from "@/lib/documents/pdf-page-count.server";
import {
  AZURE_OCR_MODEL_KINDS,
  azureStartBlocker,
  isAzureOcrModelKind,
  readOcrProviderSettings,
  type AzureOcrModelKind,
} from "@/lib/documents/ocr-config.server";
import {
  isAzureOcrEngine,
  localOcrEngineRecord,
  type OcrProvenance,
} from "@/lib/documents/ocr-provenance";
import {
  AZURE_OCR_MODELS,
  AZURE_OCR_STANDARD_LIMITS,
  azureFileLimitProblem,
  azureOcrPageRange,
  checkAzureOcr,
  signOcrJob,
  submitAzureOcr,
  verifyOcrJob,
} from "@/lib/documents/ocr-provider.server";

const migrationHint =
  "OCR requires the existing document review workflow migration 20261104054143.";

type Rpc = { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> };

const AZURE_AUDIT_PROVIDER = "azure-document-intelligence";

/**
 * Audit is best effort: provider work cannot be undone because logging is unavailable.
 * Details carry identifiers only (attachment, provider, model or engines), never OCR text.
 */
async function audit(
  supabase: unknown,
  companyId: string,
  action: string,
  details: Record<string, unknown>,
): Promise<void> {
  try {
    await (supabase as Rpc).rpc("record_app_audit_event", {
      _company_id: companyId,
      _action: action,
      _entity_type: "company",
      _entity_id: companyId,
      _details: { provider: AZURE_AUDIT_PROVIDER, ...details },
    });
  } catch {
    // Logging outages must not block or retry provider calls.
  }
}

type RpcResult = { error: { code?: string; message?: string } | null };

/**
 * Records a local (in-browser) OCR run through the checked user RPC, which requires MANAGE on the
 * company document and can only ever record provider "local". Returns false, never throws, when
 * the migration is not applied yet or recording fails: provenance must not block OCR results.
 */
async function recordLocalOcrRun(
  supabase: unknown,
  companyId: string,
  attachmentId: string,
  engine: string,
): Promise<boolean> {
  try {
    const result = (await (supabase as Rpc).rpc("record_local_document_ocr_run", {
      _company_id: companyId,
      _attachment_id: attachmentId,
      _engine: engine,
    })) as RpcResult | undefined;
    return !result?.error;
  } catch {
    return false;
  }
}

/**
 * Records a completed Azure run. Only the server can do this (service role RPC), after verifying
 * the signed job token, the user's MANAGE permission and Azure's completed result, so users
 * cannot fabricate an Azure completion. Idempotent per Azure result id.
 */
async function recordAzureOcrRun(
  companyId: string,
  attachmentId: string,
  model: AzureOcrModelKind,
  resultId: string,
  userId: string,
): Promise<"recorded" | "duplicate" | "failed"> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = (await (supabaseAdmin as unknown as Rpc).rpc(
      "record_azure_document_ocr_run",
      {
        _company_id: companyId,
        _attachment_id: attachmentId,
        _engine: AZURE_OCR_MODELS[model],
        _source_ref: resultId,
        _actor_user_id: userId,
      },
    )) as RpcResult & { data?: unknown };
    if (error) return "failed";
    return data ? "recorded" : "duplicate";
  } catch {
    return "failed";
  }
}

/** Missing table or function: the provenance migration is not applied to this database yet. */
function provenanceUnavailable(code: string | undefined): boolean {
  return code === "42P01" || code === "PGRST205" || code === "42883" || code === "PGRST202";
}

type Attachment = {
  id: string;
  entity_type: string;
  file_name: string;
  storage_path: string | null;
  storage_bucket: string | null;
  size_bytes: number | null;
  content_type: string | null;
};

/** Azure credentials for an explicit Azure request; never a silent fallback to local OCR. */
function azureCredentials(consent: boolean) {
  const settings = readOcrProviderSettings();
  const blocker = azureStartBlocker(settings, consent);
  if (blocker || !settings.credentials.configured)
    throw new Error(blocker ?? "Azure Document Intelligence is not configured.");
  return settings.credentials;
}

async function eligibleDocument(
  supabase: Parameters<typeof assertEntityAccess>[0],
  companyId: string,
  attachmentId: string,
): Promise<Attachment & { documentType: string | null }> {
  // A third-party data transfer requires the user's existing company file MANAGE right.
  await assertEntityAccess(supabase, companyId, "company", "manage");
  const { data: file, error: fileError } = await supabase
    .from("document_attachments" as never)
    .select(
      "id, entity_type, file_name, storage_path, storage_bucket, size_bytes, content_type" as never,
    )
    .eq("company_id" as never, companyId as never)
    .eq("id" as never, attachmentId as never)
    .eq("entity_type" as never, "company" as never)
    .is("deleted_at" as never, null)
    .maybeSingle();
  if (fileError) throw new Error(fileError.message);
  if (!file) throw new Error("Document not found or access denied.");
  const attachment = file as Attachment;
  if (
    attachment.storage_bucket !== COMPANY_DOCUMENTS_BUCKET ||
    !attachment.storage_path?.startsWith(`${companyId}/company/${companyId}/`)
  )
    throw new Error("OCR requires a private uploaded document.");
  if (
    !attachment.size_bytes ||
    attachment.size_bytes <= 0 ||
    attachment.size_bytes > OCR_MAX_FILE_BYTES ||
    !isOcrDocument(attachment.content_type, attachment.file_name)
  )
    throw new Error("OCR supports PDF, PNG and JPEG files up to 8 MB.");
  const { data: review, error: reviewError } = await supabase
    .from("document_reviews" as never)
    .select("status, document_type" as never)
    .eq("company_id" as never, companyId as never)
    .eq("attachment_id" as never, attachmentId as never)
    .maybeSingle();
  if (reviewError) {
    if (reviewError.code === "42P01") throw new Error(migrationHint);
    throw new Error(reviewError.message);
  }
  if (!review) throw new Error("Document must be added to the review queue before extraction.");
  const { status, document_type: documentType } = review as {
    status: string;
    document_type?: string | null;
  };
  if (status !== "needs_review" && status !== "ready")
    throw new Error("OCR is only available for documents awaiting review.");
  return { ...attachment, documentType: documentType ?? null };
}

/**
 * Which OCR methods this deployment offers. Reads server settings only: never calls Azure and never
 * returns credential values, only the names of missing settings.
 */
export const getDocumentOcrAvailability = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string }) => ({
    companyId: assertUuid(input.companyId),
  }))
  .handler(async ({ data, context }) => {
    await assertEntityAccess(context.supabase, data.companyId, "company", "manage");
    const settings = readOcrProviderSettings();
    return {
      defaultProvider: settings.defaultProvider,
      configErrors: settings.configErrors,
      local: { available: true as const, provider: "paddle" as const },
      azure: {
        enabled: settings.azure.enabled,
        configured: settings.azure.ready,
        missing: settings.azure.enabled ? settings.azure.missing : [],
        models: AZURE_OCR_MODEL_KINDS,
        tier: settings.azure.limits.tier,
        pageLimit: settings.azure.limits.maxPages,
        fileLimitMB: settings.azure.limits.maxBytes / (1024 * 1024),
      },
    };
  });

export const startDocumentOcr = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      companyId: string;
      attachmentId: string;
      consent: boolean;
      model?: AzureOcrModelKind;
    }) => {
      const model = input.model ?? "invoice";
      if (!isAzureOcrModelKind(model))
        throw new Error("Choose invoice, receipt or general document.");
      return {
        companyId: assertUuid(input.companyId),
        attachmentId: assertUuid(input.attachmentId, "file"),
        consent: input.consent === true,
        model,
      };
    },
  )
  .handler(async ({ data, context }) => {
    // Permission first: a user without MANAGE learns nothing about this deployment's Azure setup.
    await assertEntityAccess(context.supabase, data.companyId, "company", "manage");
    const config = azureCredentials(data.consent);
    const attachment = await eligibleDocument(context.supabase, data.companyId, data.attachmentId);
    if (attachment.documentType === "statement")
      throw new Error(
        "Statements are not sent to Azure invoice or receipt models. Use local capture, or import bank statements through Banking.",
      );
    // Tier limits (for example Free F0: 4 MB) are checked before the document is even downloaded.
    const limits = config.limits ?? AZURE_OCR_STANDARD_LIMITS;
    const tooLarge = azureFileLimitProblem(attachment.size_bytes ?? 0, limits);
    if (tooLarge) throw new Error(tooLarge);
    const { data: blob, error } = await context.supabase.storage
      .from(COMPANY_DOCUMENTS_BUCKET)
      .download(attachment.storage_path!);
    if (error || !blob) throw new Error("Could not access the private document.");
    if (blob.size <= 0 || blob.size > OCR_MAX_FILE_BYTES)
      throw new Error("OCR document size exceeds 8 MB.");

    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.byteLength !== attachment.size_bytes || bytes.byteLength > OCR_MAX_FILE_BYTES)
      throw new Error("Document changed or exceeded the OCR size limit.");
    if (limits.tier === "F0") {
      // The Free tier reads only the first pages; longer PDFs are refused rather than half-read.
      const pages = countPdfPages(bytes);
      if (pages !== null && pages > limits.maxPages)
        throw new Error(
          `This PDF has ${pages} pages. The Azure Free (F0) tier reads only the first ${limits.maxPages} pages, so it was not sent to Azure. Use local OCR for this document.`,
        );
    }
    const submitted = await submitAzureOcr(config, bytes, data.model);
    const jobToken = signOcrJob(config, {
      companyId: data.companyId,
      attachmentId: data.attachmentId,
      userId: context.userId,
      resultId: submitted.resultId,
      issuedAt: Date.now(),
      model: data.model,
    });
    await audit(context.supabase, data.companyId, "document.ocr.start", {
      attachment_id: data.attachmentId,
      model: AZURE_OCR_MODELS[data.model],
      pages: azureOcrPageRange(limits),
      tier: limits.tier,
      consent: true,
    });
    return {
      jobToken,
      provider: "azure-document-intelligence" as const,
      model: data.model,
      ...(submitted.retryAfterSeconds ? { retryAfterSeconds: submitted.retryAfterSeconds } : {}),
    };
  });

export const checkDocumentOcr = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; attachmentId: string; jobToken: string }) => ({
    companyId: assertUuid(input.companyId),
    attachmentId: assertUuid(input.attachmentId, "file"),
    jobToken: String(input.jobToken ?? "").slice(0, 1600),
  }))
  .handler(async ({ data, context }) => {
    // Consent was given when the job started; polling only reads that job's result.
    const config = azureCredentials(true);
    const claims = verifyOcrJob(config, data.jobToken, {
      companyId: data.companyId,
      attachmentId: data.attachmentId,
      userId: context.userId,
    });
    // A user revoked during processing must not see the provider result.
    await eligibleDocument(context.supabase, data.companyId, data.attachmentId);
    const model = claims.model ?? "invoice";
    const result = await checkAzureOcr(config, claims.resultId, model);
    // A repeated check of an already recorded Azure job is not audited or recorded again.
    const recorded =
      result.status === "completed"
        ? await recordAzureOcrRun(
            data.companyId,
            data.attachmentId,
            model,
            claims.resultId,
            context.userId,
          )
        : null;
    if (result.status !== "pending" && recorded !== "duplicate")
      await audit(context.supabase, data.companyId, `document.ocr.${result.status}`, {
        attachment_id: data.attachmentId,
        model: AZURE_OCR_MODELS[model],
      });
    return result;
  });

/**
 * Records a completed local OCR run (PaddleOCR / Tesseract / PDF text, run in the browser).
 * Stores the provider and engine identifiers only; the extracted text never reaches the server.
 * Never contacts Azure and does not depend on any Azure setting.
 */
export const recordLocalDocumentOcr = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; attachmentId: string; engines: string[] }) => ({
    companyId: assertUuid(input.companyId),
    attachmentId: assertUuid(input.attachmentId, "file"),
    engine: localOcrEngineRecord(input.engines),
  }))
  .handler(async ({ data, context }) => {
    // Same right and document checks as the review form and Azure extraction.
    await eligibleDocument(context.supabase, data.companyId, data.attachmentId);
    const recorded = await recordLocalOcrRun(
      context.supabase,
      data.companyId,
      data.attachmentId,
      data.engine,
    );
    await audit(context.supabase, data.companyId, "document.ocr.local.completed", {
      attachment_id: data.attachmentId,
      provider: "local",
      engines: data.engine.split("+"),
    });
    return { recorded };
  });

/** The most recent OCR provenance of a company document, for anyone who can view it. */
export const getDocumentOcrProvenance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((input: { companyId: string; attachmentId: string }) => ({
    companyId: assertUuid(input.companyId),
    attachmentId: assertUuid(input.attachmentId, "file"),
  }))
  .handler(async ({ data, context }): Promise<OcrProvenance | null> => {
    await assertEntityAccess(context.supabase, data.companyId, "company", "view");
    const { data: row, error } = await context.supabase
      .from("document_ocr_runs" as never)
      .select("provider, engine, created_at" as never)
      .eq("company_id" as never, data.companyId as never)
      .eq("attachment_id" as never, data.attachmentId as never)
      .order("created_at" as never, { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      if (provenanceUnavailable(error.code)) return null;
      throw new Error(error.message);
    }
    if (!row) return null;
    const run = row as { provider: string; engine: string; created_at: string };
    if (run.provider !== "local" && run.provider !== "azure") return null;
    if (run.provider === "azure" && !isAzureOcrEngine(run.engine)) return null;
    return { provider: run.provider, engine: run.engine, processedAt: run.created_at };
  });
