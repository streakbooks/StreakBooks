/**
 * OCR provenance: which provider and engine processed a document. Identifiers only — this module
 * never handles extracted text. Browser-safe: imported by the review screen and server functions.
 */

export type OcrRunProvider = "local" | "azure";
export type OcrProvenance = { provider: OcrRunProvider; engine: string; processedAt: string };

const LOCAL_ENGINE_LABELS: Record<string, string> = {
  "streakbooks-local-pdfjs-text": "PDF text layer",
  "streakbooks-local-paddleocr-ppocrv5": "PaddleOCR PP-OCRv5",
};
const TESSERACT =
  /^streakbooks-local-tesseract-[a-z]{3}(?:_[a-z]{2,8})?(?:-[a-z]{3}(?:_[a-z]{2,8})?){0,7}$/;
const AZURE_ENGINES = new Set(["prebuilt-invoice", "prebuilt-receipt", "prebuilt-layout"]);
const MAX_LOCAL_ENGINES = 4;

export function isLocalOcrEngine(id: string): boolean {
  return id in LOCAL_ENGINE_LABELS || (id.length <= 120 && TESSERACT.test(id));
}

/**
 * Validates the engine identifiers reported by local capture and returns the stored engine
 * string ("a+b", sorted). Anything that is not a known engine identifier is rejected, so free
 * text (for example document content) can never be recorded as an engine.
 */
export function localOcrEngineRecord(engines: unknown): string {
  if (!Array.isArray(engines) || engines.length === 0 || engines.length > MAX_LOCAL_ENGINES)
    throw new Error("Report between one and four local OCR engines.");
  const ids = [...new Set(engines.map((engine) => String(engine)))].sort();
  if (!ids.every(isLocalOcrEngine)) throw new Error("Unknown local OCR engine.");
  return ids.join("+");
}

export function isAzureOcrEngine(id: string): boolean {
  return AZURE_ENGINES.has(id);
}

/** A readable "processed by" line for a stored provenance record. */
export function ocrProvenanceLabel(provenance: Pick<OcrProvenance, "provider" | "engine">): string {
  if (provenance.provider === "azure") return `Azure Document Intelligence (${provenance.engine})`;
  const engines = provenance.engine.split("+").map((id) => {
    if (LOCAL_ENGINE_LABELS[id]) return LOCAL_ENGINE_LABELS[id];
    if (TESSERACT.test(id))
      return `Tesseract (${id.slice("streakbooks-local-tesseract-".length).replaceAll("-", "+")})`;
    return id;
  });
  return `Local OCR on this device (${engines.join(", ")})`;
}
