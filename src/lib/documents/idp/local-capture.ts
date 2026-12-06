import {
  applyLearnedSupplierMemory,
  consensusOcr,
  extractAccountingDocument,
  extractStatementLines,
} from "./engine";
import type { PrivateDocumentDownload } from "./local-download";
import { recognizeDocumentLocally } from "./local-ocr";
import { applyIdpRules, type IdpRule, type RuleResult } from "./rules";
export { readPrivateDocumentForLocalCapture } from "./local-download";
import type { ExtractedStatementLine, InvoiceExtraction, SupplierProfile } from "./types";

export type LocalCaptureResult = {
  extraction: InvoiceExtraction;
  statementLines: ExtractedStatementLine[];
  pageSizes: Array<{ width: number; height: number }>;
  suggestions: {
    documentType?: "unclassified" | "receipt" | "bill" | "invoice" | "statement" | "other";
    supplierName?: string;
    reference?: string;
    documentDate?: string;
    currencyCode?: string;
    totalMinor?: number;
  };
  confidence: Record<string, number>;
  ruleResult: RuleResult;
  warnings: string[];
};

function documentType(
  kind: InvoiceExtraction["kind"]["value"],
): NonNullable<LocalCaptureResult["suggestions"]["documentType"]> {
  if (kind === "bill") return "bill";
  if (kind === "receipt") return "receipt";
  if (kind === "sales_invoice") return "invoice";
  if (kind === "supplier_statement" || kind === "bank_statement") return "statement";
  if (kind === "unknown") return "unclassified";
  return "other";
}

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
  const suggestions: LocalCaptureResult["suggestions"] = {
    documentType: documentType(extraction.kind.value),
    ...(extraction.supplier ? { supplierName: extraction.supplier.value } : {}),
    ...(extraction.reference ? { reference: extraction.reference.value } : {}),
    ...(extraction.issueDate ? { documentDate: extraction.issueDate.value } : {}),
    ...(extraction.currency ? { currencyCode: extraction.currency.value } : {}),
    ...(extraction.total ? { totalMinor: extraction.total.value.minor } : {}),
  };
  const confidence: Record<string, number> = {};
  const mapping = {
    documentType: extraction.kind,
    supplierName: extraction.supplier,
    reference: extraction.reference,
    documentDate: extraction.issueDate,
    currencyCode: extraction.currency,
    totalMinor: extraction.total,
  };
  for (const [key, field] of Object.entries(mapping)) if (field) confidence[key] = field.confidence;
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
    warnings: [
      ...new Set(ocr.flatMap((result) => result.warnings ?? [])),
      ...extraction.exceptions.map((item) => item.message),
      ...ruleResult.exceptions.map((item) => item.message),
    ],
  };
}
