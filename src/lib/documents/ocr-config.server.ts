/**
 * Server-side OCR provider configuration: the single place that decides which OCR methods a
 * deployment offers.
 *
 * - Local capture (PaddleOCR + Tesseract consensus and PDF.js text, run in the browser) is the default
 *   everywhere and never depends on Azure settings.
 * - Azure Document Intelligence is optional. It is offered only when explicitly enabled; credentials
 *   existing on the server are never enough to select it.
 * - Reading configuration never calls Azure.
 */
import {
  readAzureOcrTier,
  readOcrConfig,
  type AzureOcrLimits,
  type OcrConfig,
} from "@/lib/documents/ocr-provider.server";
export {
  AZURE_OCR_F0_LIMITS,
  AZURE_OCR_STANDARD_LIMITS,
  type AzureOcrLimits,
  type AzureOcrTier,
  AZURE_OCR_MODEL_KINDS,
  AZURE_OCR_MODELS,
  isAzureOcrModelKind,
  type AzureOcrModelKind,
} from "@/lib/documents/ocr-provider.server";

export const OCR_PROVIDERS = ["paddle", "azure"] as const;
export type OcrProvider = (typeof OCR_PROVIDERS)[number];

export type OcrProviderSettings = {
  /** The method shown first. Always "paddle" unless DOCUMENT_OCR_PROVIDER=azure. */
  defaultProvider: OcrProvider;
  /** Invalid settings, by variable name. Local capture keeps working when these exist. */
  configErrors: string[];
  azure: {
    /** An administrator explicitly turned Azure on for this deployment. */
    enabled: boolean;
    /** Enabled and every server credential is present and valid. */
    ready: boolean;
    /** Names (never values) of missing or invalid Azure settings. */
    missing: string[];
    /** Page and file-size limits of the configured Azure tier (AZURE_DOCUMENT_INTELLIGENCE_TIER). */
    limits: AzureOcrLimits;
  };
};

function flag(raw: string | undefined, name: string, errors: string[]): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "" || value === "false" || value === "0") return false;
  if (value === "true" || value === "1") return true;
  errors.push(`${name} must be true or false.`);
  return false;
}

/**
 * Azure is enabled by DOCUMENT_OCR_AZURE_ENABLED=true, or by choosing it as the default provider
 * (DOCUMENT_OCR_PROVIDER=azure). Invalid values are reported and leave Azure off.
 */
export function readOcrProviderSettings(
  env: Record<string, string | undefined> = process.env,
): OcrProviderSettings & { credentials: OcrConfig } {
  const configErrors: string[] = [];
  const rawProvider = (env["DOCUMENT_OCR_PROVIDER"] ?? "").trim().toLowerCase();
  let defaultProvider: OcrProvider = "paddle";
  if (rawProvider === "azure") defaultProvider = "azure";
  else if (rawProvider !== "" && rawProvider !== "paddle")
    configErrors.push("DOCUMENT_OCR_PROVIDER must be paddle or azure.");
  const azureFlag = flag(
    env["DOCUMENT_OCR_AZURE_ENABLED"],
    "DOCUMENT_OCR_AZURE_ENABLED",
    configErrors,
  );
  const tier = readAzureOcrTier(env["AZURE_DOCUMENT_INTELLIGENCE_TIER"]);
  if (tier.error) configErrors.push(tier.error);
  const enabled = configErrors.length === 0 && (azureFlag || defaultProvider === "azure");
  if (configErrors.length) defaultProvider = "paddle";
  const credentials = readOcrConfig(env);
  return {
    defaultProvider,
    configErrors,
    azure: {
      enabled,
      ready: enabled && credentials.configured,
      missing: credentials.configured ? [] : credentials.missing,
      limits: tier.limits,
    },
    credentials,
  };
}

/**
 * Why an explicit Azure request cannot start, or null when it may. Never falls back to local OCR:
 * the user chose Azure, so they are told what is wrong and can retry or pick local OCR themselves.
 */
export function azureStartBlocker(settings: OcrProviderSettings, consent: boolean): string | null {
  if (settings.configErrors.length)
    return `OCR settings are invalid (${settings.configErrors.join(" ")}). Local OCR is still available.`;
  if (!settings.azure.enabled)
    return "Azure Document Intelligence is not enabled for this deployment. Use local OCR, or ask an administrator to enable Azure.";
  if (!settings.azure.ready)
    return `Azure Document Intelligence was selected but is not configured. Missing server settings: ${settings.azure.missing.join(", ")}. Use local OCR, or ask an administrator to add them.`;
  if (!consent)
    return "Confirm that this document may be sent to Microsoft Azure before extraction.";
  return null;
}
