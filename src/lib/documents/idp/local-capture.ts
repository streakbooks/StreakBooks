import {
  applyLearnedSupplierMemory,
  extractAccountingDocument,
  extractStatementLines,
} from "./engine";
import type { PrivateDocumentDownload } from "./local-download";
import { recognizeDocumentLocally } from "./local-ocr";
export { readPrivateDocumentForLocalCapture } from "./local-download";
import type { ExtractedStatementLine, InvoiceExtraction } from "./types";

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
  acceptedSupplierNames?: string[];
}): Promise<LocalCaptureResult> {
  const ocr = await recognizeDocumentLocally(input);
  const extraction = applyLearnedSupplierMemory(
    extractAccountingDocument([ocr]),
    input.acceptedSupplierNames ?? [],
  );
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
        ? extractStatementLines([ocr], extraction.currency?.value ?? "")
        : [],
    pageSizes: ocr.pages.map((page) => ({ width: page.width ?? 0, height: page.height ?? 0 })),
    suggestions,
    confidence,
    warnings: [...(ocr.warnings ?? []), ...extraction.exceptions.map((item) => item.message)],
  };
}
