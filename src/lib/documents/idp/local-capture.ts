import {
  applyLearnedSupplierMemory,
  consensusOcr,
  extractAccountingDocument,
  extractStatementLines,
} from "./engine";
import type { PrivateDocumentDownload } from "./local-download";
import { recognizeDocumentLocally } from "./local-ocr";
import { applyIdpRules, type IdpRule, type RuleResult } from "./rules";
import { suggestionsFromExtraction, type ExtractionSuggestions } from "./suggestions";
export { readPrivateDocumentForLocalCapture } from "./local-download";
import type { ExtractedStatementLine, InvoiceExtraction, SupplierProfile } from "./types";

export type LocalCaptureResult = {
  extraction: InvoiceExtraction;
  statementLines: ExtractedStatementLine[];
  pageSizes: Array<{ width: number; height: number }>;
  suggestions: ExtractionSuggestions;
  confidence: Record<string, number>;
  ruleResult: RuleResult;
  warnings: string[];
  /** Identifiers of the local engines that produced text (provenance only, never content). */
  engines: string[];
};

export async function runLocalDocumentCapture(input: {
  bytes: Uint8Array;
  fileName: string;
  contentType: string | null;
  supplierProfiles?: SupplierProfile[];
  acceptedSupplierNames?: string[];
  rules?: IdpRule[];
  languageHints?: string[];
}): Promise<LocalCaptureResult> {
  const ocr = await recognizeDocumentLocally(input);
  const consensus = consensusOcr(ocr);
  const extraction = applyLearnedSupplierMemory(
    extractAccountingDocument([consensus], input.supplierProfiles ?? [], {
      ...(input.languageHints ? { languageHints: input.languageHints } : {}),
    }),
    input.acceptedSupplierNames ?? [],
  );
  const ruleResult = applyIdpRules(extraction, input.rules ?? []);
  const { suggestions, confidence } = suggestionsFromExtraction(extraction);
  return {
    extraction,
    statementLines:
      extraction.kind.value === "supplier_statement"
        ? extractStatementLines([consensus], extraction.currency?.value ?? "")
        : [],
    pageSizes: [
      ...new Map(ocr.flatMap((result) => result.pages).map((page) => [page.page, page])).values(),
    ]
      .sort((a, b) => a.page - b.page)
      .map((page) => ({ width: page.width ?? 0, height: page.height ?? 0 })),
    suggestions,
    confidence,
    ruleResult,
    engines: [...new Set(ocr.map((result) => result.engine))],
    warnings: [
      ...new Set(ocr.flatMap((result) => result.warnings ?? [])),
      ...extraction.exceptions.map((item) => item.message),
      ...ruleResult.exceptions.map((item) => item.message),
    ],
  };
}
