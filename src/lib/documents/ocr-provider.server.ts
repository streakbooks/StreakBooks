/**
 * Azure Document Intelligence REST v4.0 (2024-11-30 GA): invoice, receipt and layout models.
 * Runs only in trusted server functions; the API key and raw document bytes
 * must never be returned to the browser. Nothing here runs unless a server function was asked,
 * by an explicit user action with consent, to use Azure (see ocr-config.server.ts).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  OCR_MAX_FILE_BYTES,
  parseAzureInvoiceSuggestions,
  parseAzureReceiptSuggestions,
  type OcrSuggestions,
} from "@/lib/documents/ocr-model";
import { extractAccountingDocument } from "@/lib/documents/idp/engine";
import { suggestionsFromExtraction } from "@/lib/documents/idp/suggestions";
import type { InvoiceExtraction, OcrResult, Point } from "@/lib/documents/idp/types";

const VERSION = "2024-11-30";
/** Azure models StreakBooks maps into its provider-neutral IDP contract. */
export const AZURE_OCR_MODELS = {
  invoice: "prebuilt-invoice",
  receipt: "prebuilt-receipt",
  layout: "prebuilt-layout",
} as const;
export type AzureOcrModelKind = keyof typeof AZURE_OCR_MODELS;
export const AZURE_OCR_MODEL_KINDS = Object.keys(AZURE_OCR_MODELS) as AzureOcrModelKind[];
export function isAzureOcrModelKind(value: unknown): value is AzureOcrModelKind {
  return typeof value === "string" && (AZURE_OCR_MODEL_KINDS as string[]).includes(value);
}
/** Only the first pages are analysed: bounds cost and matches the review form's needs. */
export const AZURE_OCR_PAGE_RANGE = "1-3";

/**
 * Azure pricing tiers with their own request limits. Only the Free (F0) tier is restricted
 * further than StreakBooks' own limits; every other tier uses the standard limits.
 */
export type AzureOcrTier = "standard" | "F0";
export type AzureOcrLimits = { tier: AzureOcrTier; maxPages: number; maxBytes: number };
export const AZURE_OCR_STANDARD_LIMITS: AzureOcrLimits = {
  tier: "standard",
  maxPages: 3,
  maxBytes: OCR_MAX_FILE_BYTES,
};
/** Free F0: Azure analyses only the first 2 pages and accepts files up to 4 MB. */
export const AZURE_OCR_F0_LIMITS: AzureOcrLimits = {
  tier: "F0",
  maxPages: 2,
  maxBytes: 4 * 1024 * 1024,
};

/**
 * AZURE_DOCUMENT_INTELLIGENCE_TIER: empty, "S0" or "standard" for paid tiers, "F0" for Free.
 * Invalid values are returned as an error; the caller reports them and keeps Azure off.
 */
export function readAzureOcrTier(raw: string | undefined): {
  limits: AzureOcrLimits;
  error?: string;
} {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "f0") return { limits: AZURE_OCR_F0_LIMITS };
  if (value === "" || value === "s0" || value === "standard")
    return { limits: AZURE_OCR_STANDARD_LIMITS };
  return {
    limits: AZURE_OCR_STANDARD_LIMITS,
    error: "AZURE_DOCUMENT_INTELLIGENCE_TIER must be F0, S0 or empty.",
  };
}

export function azureOcrPageRange(limits: AzureOcrLimits = AZURE_OCR_STANDARD_LIMITS): string {
  return `1-${limits.maxPages}`;
}

/** Why a file cannot be sent to Azure under the configured tier, or null when it can. */
export function azureFileLimitProblem(byteLength: number, limits: AzureOcrLimits): string | null {
  if (byteLength <= limits.maxBytes) return null;
  const mb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
  return limits.tier === "F0"
    ? `This file is ${mb(byteLength)} MB. The Azure Free (F0) tier accepts files up to ${mb(limits.maxBytes)} MB. Use local OCR for this document.`
    : `This file is ${mb(byteLength)} MB. Azure extraction accepts files up to ${mb(limits.maxBytes)} MB. Use local OCR for this document.`;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOB_TTL_MS = 45 * 60 * 1000;

export type OcrConfig =
  | { configured: false; missing: string[] }
  | {
      configured: true;
      endpoint: string;
      apiKey: string;
      signingKey: string;
      /** Tier limits; the standard limits when not given. */
      limits?: AzureOcrLimits;
    };

function providerEndpoint(input: string): string | null {
  try {
    const url = new URL(input.trim());
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      (url.pathname !== "/" && url.pathname !== "")
    )
      return null;
    if (!/^[a-z0-9-]+\.cognitiveservices\.azure\.com$/.test(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function readOcrConfig(env: Record<string, string | undefined> = process.env): OcrConfig {
  const endpoint = providerEndpoint(env["AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT"] ?? "");
  const apiKey = (env["AZURE_DOCUMENT_INTELLIGENCE_KEY"] ?? "").trim();
  const signingKey = (env["DOCUMENT_OCR_JOB_SIGNING_KEY"] ?? "").trim();
  const missing = [
    ...(endpoint ? [] : ["AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT"]),
    ...(apiKey ? [] : ["AZURE_DOCUMENT_INTELLIGENCE_KEY"]),
    ...(signingKey.length >= 32 ? [] : ["DOCUMENT_OCR_JOB_SIGNING_KEY (min 32 characters)"]),
  ];
  return missing.length
    ? { configured: false, missing }
    : {
        configured: true,
        endpoint: endpoint!,
        apiKey,
        signingKey,
        limits: readAzureOcrTier(env["AZURE_DOCUMENT_INTELLIGENCE_TIER"]).limits,
      };
}

type ReadyConfig = Extract<OcrConfig, { configured: true }>;

function analyzeUrl(config: ReadyConfig, kind: AzureOcrModelKind): string {
  return `${config.endpoint}/documentintelligence/documentModels/${AZURE_OCR_MODELS[kind]}:analyze?api-version=${VERSION}&pages=${azureOcrPageRange(config.limits)}`;
}
function resultUrl(config: ReadyConfig, kind: AzureOcrModelKind, resultId: string): string {
  if (!UUID.test(resultId)) throw new Error("Invalid extraction identifier.");
  return `${config.endpoint}/documentintelligence/documentModels/${AZURE_OCR_MODELS[kind]}/analyzeResults/${resultId}?api-version=${VERSION}`;
}

/** Retry-After in whole seconds, bounded so a provider cannot stall the review screen. */
export function retryAfterSeconds(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = /^\d+$/.test(raw.trim())
    ? Number(raw.trim())
    : Math.ceil((Date.parse(raw) - Date.now()) / 1000);
  if (!Number.isFinite(seconds)) return undefined;
  return Math.max(1, Math.min(60, seconds));
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Provider HTTP failures as user-facing messages. Never includes the key or response body. */
export function azureFailureMessage(status: number, wait?: number): string {
  if (status === 401 || status === 403)
    return "Azure rejected the server credentials. Ask an administrator to check the Azure Document Intelligence key and endpoint.";
  if (status === 429)
    return `Azure is rate-limiting requests. Try again${wait ? ` in about ${wait} seconds` : " shortly"}, or use local OCR.`;
  if (status === 400 || status === 415 || status === 422)
    return "Azure could not read this file. Check that it is a valid PDF, PNG or JPEG, or use local OCR.";
  if (status === 404) return "The Azure result is no longer available. Start a new extraction.";
  if (status >= 500)
    return "Azure Document Intelligence is temporarily unavailable. Try again shortly, or use local OCR.";
  return "OCR provider did not accept this document.";
}

export async function submitAzureOcr(
  config: ReadyConfig,
  fileBytes: Uint8Array,
  kind: AzureOcrModelKind,
  fetchImpl: typeof fetch = fetch,
): Promise<{ resultId: string; retryAfterSeconds?: number }> {
  if (!isAzureOcrModelKind(kind)) throw new Error("Unsupported Azure model.");
  // Tier limits are checked before any bytes leave the server.
  const tooLarge = azureFileLimitProblem(
    fileBytes.byteLength,
    config.limits ?? AZURE_OCR_STANDARD_LIMITS,
  );
  if (tooLarge) throw new Error(tooLarge);
  let response: Response;
  try {
    response = await fetchImpl(analyzeUrl(config, kind), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: {
        "Ocp-Apim-Subscription-Key": config.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ base64Source: Buffer.from(fileBytes).toString("base64") }),
    });
  } catch (error) {
    // Submission is not retried automatically: a repeated POST could be billed twice.
    if (isTimeout(error))
      throw new Error("Azure did not respond in time. Try again, or use local OCR.");
    throw new Error("Could not reach Azure Document Intelligence. Try again, or use local OCR.");
  }
  if (response["status"] !== 202)
    throw new Error(azureFailureMessage(response["status"], retryAfterSeconds(response)));
  const model = AZURE_OCR_MODELS[kind];
  const operation = response.headers.get("operation-location");
  if (!operation) throw new Error("OCR provider did not provide a result identifier.");
  let parsed: URL;
  try {
    parsed = new URL(operation);
  } catch {
    throw new Error("Unexpected OCR result location.");
  }
  const expectedPrefix = `${config.endpoint}/documentintelligence/documentModels/${model}/analyzeResults/`;
  if (
    !parsed.toString().startsWith(expectedPrefix) ||
    parsed.origin !== config.endpoint ||
    parsed.searchParams.get("api-version") !== VERSION ||
    parsed.searchParams.size !== 1 ||
    parsed.hash
  )
    throw new Error("Unexpected OCR result location.");
  const id = parsed.pathname.slice(new URL(expectedPrefix).pathname.length);
  if (!UUID.test(id)) throw new Error("Invalid OCR result identifier.");
  const wait = retryAfterSeconds(response);
  return { resultId: id, ...(wait ? { retryAfterSeconds: wait } : {}) };
}

/** Invoice-model submission (kept for existing callers and tests). */
export async function submitAzureInvoiceOcr(
  config: ReadyConfig,
  fileBytes: Uint8Array,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  return (await submitAzureOcr(config, fileBytes, "invoice", fetchImpl)).resultId;
}

export type OcrJobClaims = {
  companyId: string;
  attachmentId: string;
  userId: string;
  resultId: string;
  issuedAt: number;
  /** Azure model the result belongs to. Absent in tokens issued before model choice: invoice. */
  model?: AzureOcrModelKind;
};
export function signOcrJob(config: ReadyConfig, claims: OcrJobClaims): string {
  const encoded = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = createHmac("sha256", config.signingKey).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}
export function verifyOcrJob(
  config: ReadyConfig,
  token: string,
  scope: { companyId: string; attachmentId: string; userId: string },
  now: number = Date.now(),
): OcrJobClaims {
  if (!token || token.length > 1500 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
    throw new Error("Invalid or expired extraction request.");
  const [encoded, signature] = token.split(".");
  const expected = createHmac("sha256", config.signingKey).update(encoded!).digest();
  const given = Buffer.from(signature!, "base64url");
  if (
    given.length !== expected.length ||
    given.toString("base64url") !== signature ||
    !timingSafeEqual(expected, given)
  )
    throw new Error("Invalid or expired extraction request.");
  let parsed: Partial<OcrJobClaims>;
  try {
    parsed = JSON.parse(
      Buffer.from(encoded!, "base64url").toString("utf8"),
    ) as Partial<OcrJobClaims>;
  } catch {
    throw new Error("Invalid or expired extraction request.");
  }
  if (
    parsed.companyId !== scope.companyId ||
    parsed.attachmentId !== scope.attachmentId ||
    parsed.userId !== scope.userId ||
    !UUID.test(parsed.resultId ?? "") ||
    (parsed.model !== undefined && !isAzureOcrModelKind(parsed.model)) ||
    typeof parsed.issuedAt !== "number" ||
    !Number.isFinite(parsed.issuedAt) ||
    parsed.issuedAt > now + 5000 ||
    now - parsed.issuedAt > JOB_TTL_MS
  )
    throw new Error("Invalid or expired extraction request.");
  return parsed as OcrJobClaims;
}

type AzureLayoutPayload = {
  analyzeResult?: {
    pages?: Array<{
      pageNumber?: number;
      width?: number;
      height?: number;
      lines?: Array<{ content?: string; confidence?: number; polygon?: number[] }>;
    }>;
  };
};

/** Convert provider layout to the stable internal evidence contract before extraction. */
function azureOcrEvidence(input: unknown): OcrResult {
  const payload = input && typeof input === "object" ? (input as AzureLayoutPayload) : {};
  return {
    engine: "azure-document-intelligence",
    pages: (payload.analyzeResult?.pages ?? []).map((page, pageIndex) => ({
      page:
        Number.isSafeInteger(page.pageNumber) && page.pageNumber! > 0
          ? page.pageNumber!
          : pageIndex + 1,
      ...(typeof page.width === "number" ? { width: page.width } : {}),
      ...(typeof page.height === "number" ? { height: page.height } : {}),
      lines: (page.lines ?? []).flatMap((line) => {
        const text = typeof line.content === "string" ? line.content.trim().slice(0, 1000) : "";
        if (!text) return [];
        const polygon = line.polygon;
        const points: Point[] = [];
        if (polygon && polygon.length >= 8 && polygon.length % 2 === 0) {
          for (let index = 0; index < polygon.length; index += 2) {
            const x = polygon[index];
            const y = polygon[index + 1];
            if (
              typeof x === "number" &&
              Number.isFinite(x) &&
              typeof y === "number" &&
              Number.isFinite(y)
            )
              points.push({ x, y });
          }
        }
        const confidence =
          typeof line.confidence === "number" && Number.isFinite(line.confidence)
            ? Math.max(0, Math.min(1, line.confidence))
            : undefined;
        return [
          {
            text,
            ...(points.length >= 4 ? { region: { page: pageIndex + 1, polygon: points } } : {}),
            ...(confidence === undefined ? {} : { words: [{ text, confidence }] }),
          },
        ];
      }),
    })),
  };
}

export type AzureOcrCheck =
  | { status: "pending"; retryAfterSeconds?: number }
  | { status: "failed"; message: string }
  | {
      status: "completed";
      model: AzureOcrModelKind;
      suggestions: OcrSuggestions;
      confidence: Record<string, number>;
      warnings: string[];
      accountingExtraction: InvoiceExtraction;
      pageSizes: Array<{ width: number; height: number }>;
    };

/** Structured fields come from the chosen model; evidence always comes from the shared engine. */
export function normalizeAzureResult(
  payload: Record<string, unknown>,
  kind: AzureOcrModelKind,
): Extract<AzureOcrCheck, { status: "completed" }> {
  const evidence = azureOcrEvidence(payload);
  const accountingExtraction = extractAccountingDocument([evidence]);
  const pageSizes = evidence.pages.map((page) => ({
    width: page.width ?? 0,
    height: page.height ?? 0,
  }));
  if (kind === "layout") {
    // No structured model: suggestions come from the same deterministic engine as local capture.
    const { suggestions, confidence } = suggestionsFromExtraction(accountingExtraction);
    const warnings = accountingExtraction.exceptions.map((item) => item.message);
    if (accountingExtraction.kind.value === "bank_statement")
      warnings.unshift(
        "This looks like a bank statement. Import it through the bank statement workflow instead.",
      );
    return {
      status: "completed",
      model: kind,
      suggestions: suggestions as OcrSuggestions,
      confidence,
      warnings,
      accountingExtraction,
      pageSizes,
    };
  }
  const parsed =
    kind === "receipt"
      ? parseAzureReceiptSuggestions(payload)
      : parseAzureInvoiceSuggestions(payload);
  // The invoice model reads purchase and sales invoices alike; the engine decides which it is.
  if (kind === "invoice" && accountingExtraction.kind.value === "sales_invoice")
    parsed.suggestions.documentType = "invoice";
  return { status: "completed", model: kind, ...parsed, accountingExtraction, pageSizes };
}

export async function checkAzureOcr(
  config: ReadyConfig,
  resultId: string,
  kind: AzureOcrModelKind,
  fetchImpl: typeof fetch = fetch,
): Promise<AzureOcrCheck> {
  if (!isAzureOcrModelKind(kind)) throw new Error("Unsupported Azure model.");
  let response: Response;
  try {
    response = await fetchImpl(resultUrl(config, kind, resultId), {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { "Ocp-Apim-Subscription-Key": config.apiKey },
    });
  } catch (error) {
    // Polling is read-only, so a timeout or network blip just means "check again".
    if (isTimeout(error)) return { status: "pending", retryAfterSeconds: 5 };
    return { status: "pending", retryAfterSeconds: 10 };
  }
  if (response.status === 429 || response.status >= 500)
    return { status: "pending", retryAfterSeconds: retryAfterSeconds(response) ?? 10 };
  if (response.status === 404) return { status: "failed", message: azureFailureMessage(404) };
  if (response.status === 401 || response.status === 403)
    throw new Error(azureFailureMessage(response.status));
  if (!response.ok) throw new Error("Could not check the OCR provider result.");
  // Avoid buffering an unbounded provider response.
  if (Number(response.headers.get("content-length") ?? 0) > 4_000_000)
    throw new Error("OCR provider response exceeded the supported limit.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("OCR provider returned an empty result.");
  const chunks: Uint8Array[] = [];
  let count = 0;
  try {
    while (true) {
      const read = await reader.read();
      if (read.done) break;
      count += read.value.byteLength;
      if (count > 4_000_000) throw new Error("OCR provider response exceeded the supported limit.");
      chunks.push(read.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const content = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(content) as Record<string, unknown>;
  } catch {
    throw new Error("OCR provider returned invalid JSON.");
  }
  const status = payload["status"];
  if (status === "running" || status === "notStarted") {
    const wait = retryAfterSeconds(response);
    return wait ? { status: "pending", retryAfterSeconds: wait } : { status: "pending" };
  }
  if (status === "failed" || status === "canceled")
    return { status: "failed", message: "OCR extraction could not be completed." };
  if (status !== "succeeded") throw new Error("Unknown OCR provider status.");
  try {
    return normalizeAzureResult(payload, kind);
  } catch {
    return {
      status: "failed",
      message:
        kind === "receipt"
          ? "No structured receipt fields were found. Enter the details manually."
          : kind === "layout"
            ? "No readable text was found. Enter the details manually."
            : "No structured invoice fields were found. Enter the details manually.",
    };
  }
}

/** Invoice-model polling (kept for existing callers and tests). */
export async function checkAzureInvoiceOcr(
  config: ReadyConfig,
  resultId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AzureOcrCheck> {
  return checkAzureOcr(config, resultId, "invoice", fetchImpl);
}
