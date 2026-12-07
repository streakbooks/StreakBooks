/**
 * Review-form suggestions derived from the provider-neutral extraction. Shared by local capture and
 * Azure so both providers fill the review form the same way. Missing values stay missing.
 */
import type { InvoiceExtraction } from "./types";

export type ReviewSuggestionType =
  "unclassified" | "receipt" | "bill" | "invoice" | "statement" | "other";

export type ExtractionSuggestions = {
  documentType?: ReviewSuggestionType;
  supplierName?: string;
  reference?: string;
  documentDate?: string;
  currencyCode?: string;
  totalMinor?: number;
};

export function reviewDocumentType(kind: InvoiceExtraction["kind"]["value"]): ReviewSuggestionType {
  if (kind === "bill") return "bill";
  if (kind === "receipt") return "receipt";
  if (kind === "sales_invoice") return "invoice";
  if (kind === "supplier_statement" || kind === "bank_statement") return "statement";
  if (kind === "unknown") return "unclassified";
  return "other";
}

export function suggestionsFromExtraction(extraction: InvoiceExtraction): {
  suggestions: ExtractionSuggestions;
  confidence: Record<string, number>;
} {
  const suggestions: ExtractionSuggestions = {
    documentType: reviewDocumentType(extraction.kind.value),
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
  return { suggestions, confidence };
}
