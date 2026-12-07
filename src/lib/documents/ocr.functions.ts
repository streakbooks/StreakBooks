import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertUuid } from "@/lib/company-validation";
import { assertEntityAccess } from "@/lib/documents/attachments.functions";
import { COMPANY_DOCUMENTS_BUCKET } from "@/lib/documents/attachments";
import { isOcrDocument, OCR_MAX_FILE_BYTES } from "@/lib/documents/ocr-model";
import {
  AZURE_OCR_MODEL_KINDS,
  azureStartBlocker,
  isAzureOcrModelKind,
  readOcrProviderSettings,
  type AzureOcrModelKind,
} from "@/lib/documents/ocr-config.server";
import {
  AZURE_OCR_MODELS,
  AZURE_OCR_PAGE_RANGE,
  checkAzureOcr,
  signOcrJob,
  submitAzureOcr,
  verifyOcrJob,
} from "@/lib/documents/ocr-provider.server";

const migrationHint =
  "OCR requires the existing document review workflow migration 20261104054143.";

type Rpc = { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> };

/** Audit is best effort: provider work cannot be undone because logging is unavailable. */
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
      _details: { provider: "azure-document-intelligence", ...details },
    });
  } catch {
    // Logging outages must not block or retry provider calls.
  }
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
        pageLimit: 3,
        fileLimitMB: 8,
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
    const { data: blob, error } = await context.supabase.storage
      .from(COMPANY_DOCUMENTS_BUCKET)
      .download(attachment.storage_path!);
    if (error || !blob) throw new Error("Could not access the private document.");
    if (blob.size <= 0 || blob.size > OCR_MAX_FILE_BYTES)
      throw new Error("OCR document size exceeds 8 MB.");

    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.byteLength !== attachment.size_bytes || bytes.byteLength > OCR_MAX_FILE_BYTES)
      throw new Error("Document changed or exceeded the OCR size limit.");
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
      pages: AZURE_OCR_PAGE_RANGE,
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
    if (result.status !== "pending")
      await audit(context.supabase, data.companyId, `document.ocr.${result.status}`, {
        attachment_id: data.attachmentId,
        model: AZURE_OCR_MODELS[model],
      });
    return result;
  });
