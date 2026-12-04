import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { FileScan, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useCan } from "@/hooks/use-can";
import { Button } from "@/components/ui/button";
import { QueryErrorState } from "@/components/common/QueryErrorState";
import { DocumentEvidenceMap } from "@/components/documents/DocumentEvidenceMap";
import { friendlyAuthError } from "@/lib/auth-helpers";
import {
  checkDocumentOcr,
  getDocumentOcrAvailability,
  startDocumentOcr,
} from "@/lib/documents/ocr.functions";
import { getAttachmentDownload } from "@/lib/documents/attachments.functions";
import { listDocumentIdpSupplierMemory } from "@/lib/documents/review.functions";
import { getDocumentIdpPurchaseOrderMatches } from "@/lib/documents/idp/match.functions";
import { getDocumentIdpAccountSuggestions } from "@/lib/documents/idp/coding.functions";
import { getDocumentIdpTaxSuggestions } from "@/lib/documents/idp/tax-suggestions.functions";
import { getDocumentIdpDuplicateSuggestions } from "@/lib/documents/idp/duplicate-suggestions.functions";
import { getDocumentIdpSupplierStatementReconciliation } from "@/lib/documents/idp/statement-reconciliation.functions";
import {
  readPrivateDocumentForLocalCapture,
  runLocalDocumentCapture,
} from "@/lib/documents/idp/local-capture";
import type { OcrSuggestions } from "@/lib/documents/ocr-model";
import type { InvoiceExtraction } from "@/lib/documents/idp/types";

type Result =
  | { status: "pending" }
  | { status: "failed"; message: string }
  | {
      status: "completed";
      suggestions: OcrSuggestions;
      confidence: Record<string, number>;
      warnings: string[];
      accountingExtraction: InvoiceExtraction;
      source: "local" | "azure";
      previewUrl?: string;
      previewContentType?: string;
      pageSizes?: Array<{ width: number; height: number }>;
      purchaseOrderMatches?: PurchaseOrderMatch[];
      purchaseOrderMatchWarning?: string;
      accountSuggestions?: AccountSuggestions;
      accountSuggestionWarning?: string;
      taxSuggestions?: TaxSuggestions;
      taxSuggestionWarning?: string;
      duplicateMatches?: DuplicateMatches;
      duplicateCounterpartyMatched?: boolean;
      duplicateExpenseClaimsChecked?: boolean;
      duplicateScanTruncated?: boolean;
      duplicateSuggestionWarning?: string;
      statementReconciliation?: StatementReconciliation;
      statementReconciliationWarning?: string;
    };

type PurchaseOrderMatch = {
  orderId: string;
  orderNumber: string | null;
  supplierName: string;
  currency: string;
  totalMinor: number;
  orderDate: string;
  status: string;
  supplierConfidence: number;
  mode: "two_way" | "three_way";
  matchStatus: "pass" | "fail" | "incomplete";
  matchedLines: number;
  invoiceLines: number;
  exceptions: string[];
};

type AccountSuggestions = {
  supplier: { supplierId: string; displayName: string; confidence: number } | null;
  lines: Array<{
    description: string;
    candidates: Array<{
      accountId: string;
      label: string;
      acceptedCount: number;
      reasons: string[];
      confidence: number;
    }>;
  }>;
};

type TaxSuggestions = Array<{
  description: string;
  rateBps: number | null;
  status:
    | "rate_missing"
    | "date_required"
    | "treatment_required"
    | "no_matching_code"
    | "suggested"
    | "choice_required";
  candidates: Array<{
    id: string;
    code: string;
    name: string;
    treatment: string;
    rateBps: number;
    jurisdictionCode: string | null;
    isRecoverable: boolean;
  }>;
}>;

type DuplicateMatches = Array<{
  documentId: string;
  matchKey: string;
  entityType: "purchase_bill" | "purchase_expense" | "expense_claim_line" | "sales_invoice";
  counterpartyName: string;
  reference: string | null;
  totalMinor: number;
  currency: string;
  date: string;
  confidence: number;
  reasons: Array<"counterparty_reference" | "counterparty_amount_date">;
}>;

type StatementReconciliation = {
  supplierMatched: boolean;
  scanTruncated: boolean;
  lines: Array<{
    status:
      "matched" | "probable_match" | "missing_in_books" | "amount_mismatch" | "ambiguous_match";
    confidence: number;
    statement: {
      date: string;
      description: string;
      reference: string | null;
      totalMinor: number;
      currency: string;
    };
    record: {
      id: string;
      entryKind: "bill" | "credit_note" | "payment";
      reference: string | null;
      date: string;
      totalMinor: number;
      currency: string;
      status: string;
    } | null;
  }>;
  notOnStatement: Array<{
    id: string;
    entryKind: "bill" | "credit_note" | "payment";
    reference: string | null;
    date: string;
    totalMinor: number;
    currency: string;
    status: string;
  }>;
};

function supplierRecordPath(kind: "bill" | "credit_note" | "payment", id: string): string {
  if (kind === "credit_note") return `/purchases/credit-notes/${id}`;
  if (kind === "payment") return `/purchases/payments/${id}`;
  return `/purchases/bills/${id}`;
}

function supplierRecordLabel(kind: "bill" | "credit_note" | "payment"): string {
  if (kind === "credit_note") return "Credit note";
  if (kind === "payment") return "Payment";
  return "Bill";
}

function formatMinorCurrency(minor: number, currency: string): string {
  const formatter = new Intl.NumberFormat(undefined, { style: "currency", currency });
  const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return formatter.format(minor / 10 ** fractionDigits);
}

const TITLES: Array<[keyof OcrSuggestions, string]> = [
  ["documentType", "Type"],
  ["supplierName", "Supplier"],
  ["reference", "Reference"],
  ["documentDate", "Document date"],
  ["currencyCode", "Currency"],
  ["totalMinor", "Amount in minor units"],
];

/** OCR suggestions are advisory and are not saved until the user saves the review form. */
export function DocumentOcrPanel({
  companyId,
  attachmentId,
  onApply,
}: {
  companyId: string;
  attachmentId: string;
  onApply: (suggestions: OcrSuggestions) => void;
}) {
  const availabilityFn = useServerFn(getDocumentOcrAvailability);
  const startFn = useServerFn(startDocumentOcr);
  const checkFn = useServerFn(checkDocumentOcr);
  const downloadFn = useServerFn(getAttachmentDownload);
  const supplierMemoryFn = useServerFn(listDocumentIdpSupplierMemory);
  const purchaseOrderMatchesFn = useServerFn(getDocumentIdpPurchaseOrderMatches);
  const accountSuggestionsFn = useServerFn(getDocumentIdpAccountSuggestions);
  const taxSuggestionsFn = useServerFn(getDocumentIdpTaxSuggestions);
  const duplicateSuggestionsFn = useServerFn(getDocumentIdpDuplicateSuggestions);
  const statementReconciliationFn = useServerFn(getDocumentIdpSupplierStatementReconciliation);
  const { can } = useCan();
  const [confirmed, setConfirmed] = useState(false);
  const [jobToken, setJobToken] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const liveScope = useRef(`${companyId}:${attachmentId}`);
  const previewUrl = useRef<string | null>(null);
  liveScope.current = `${companyId}:${attachmentId}`;

  useEffect(() => {
    setConfirmed(false);
    setJobToken(null);
    setResult(null);
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = null;
    return () => {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = null;
    };
  }, [companyId, attachmentId]);

  const available = useQuery({
    queryKey: ["document-ocr-availability", companyId],
    queryFn: () => availabilityFn({ data: { companyId } }),
    retry: false,
  });
  const start = useMutation({
    mutationFn: (input: { companyId: string; attachmentId: string; consent: boolean }) =>
      startFn({ data: input }),
    onSuccess: (value, input) => {
      if (liveScope.current !== `${input.companyId}:${input.attachmentId}`) return;
      setJobToken(value.jobToken);
      setResult({ status: "pending" });
      toast.success("Extraction requested. Select Check OCR result when ready.");
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const check = useMutation({
    mutationFn: (input: { companyId: string; attachmentId: string; jobToken: string }) =>
      checkFn({ data: input }),
    onSuccess: (value, input) => {
      if (liveScope.current !== `${input.companyId}:${input.attachmentId}`) return;
      setResult(value.status === "completed" ? { ...value, source: "azure" } : value);
      if (value.status === "pending") toast.info("OCR is still processing. Check again shortly.");
      else if (value.status === "failed") toast.error(friendlyAuthError(value.message));
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });
  const localCapture = useMutation({
    mutationFn: async (input: { companyId: string; attachmentId: string }) => {
      const downloaded = await downloadFn({ data: input });
      const bytes = await readPrivateDocumentForLocalCapture(downloaded);
      const acceptedSupplierNames = await supplierMemoryFn({
        data: { companyId: input.companyId, attachmentId: input.attachmentId },
      });
      const capture = await runLocalDocumentCapture({
        bytes,
        fileName: downloaded.fileName,
        contentType: downloaded.kind === "inline" ? downloaded.contentType : null,
        acceptedSupplierNames,
      });
      let purchaseOrderMatches: PurchaseOrderMatch[] | undefined;
      let purchaseOrderMatchWarning: string | undefined;
      let accountSuggestions: AccountSuggestions | undefined;
      let accountSuggestionWarning: string | undefined;
      let taxSuggestions: TaxSuggestions | undefined;
      let taxSuggestionWarning: string | undefined;
      let duplicateMatches: DuplicateMatches | undefined;
      let duplicateCounterpartyMatched: boolean | undefined;
      let duplicateExpenseClaimsChecked: boolean | undefined;
      let duplicateScanTruncated: boolean | undefined;
      let duplicateSuggestionWarning: string | undefined;
      let statementReconciliation: StatementReconciliation | undefined;
      let statementReconciliationWarning: string | undefined;
      const supplierName = capture.extraction.supplier?.value;
      const currency = capture.extraction.currency?.value;
      if (
        can("purchases.view") &&
        supplierName &&
        currency &&
        capture.extraction.kind.value === "supplier_statement" &&
        capture.statementLines.length
      ) {
        try {
          statementReconciliation = await statementReconciliationFn({
            data: {
              companyId: input.companyId,
              supplierName,
              currency,
              lines: capture.statementLines.flatMap((line) => {
                const amount = line.debit?.value ?? line.credit?.value;
                if (!amount) return [];
                return [
                  {
                    date: line.date.value,
                    description: line.description.value,
                    reference: line.reference?.value ?? null,
                    totalMinor: amount.minor,
                    currency: amount.currency,
                  },
                ];
              }),
            },
          });
        } catch {
          statementReconciliationWarning =
            "Supplier statement matches could not be verified. Review the supplier ledger manually.";
        }
      }
      if (can("purchases.view") && supplierName && currency) {
        const lines = capture.extraction.lineItems.flatMap((line) => {
          const quantity = line.quantity?.value;
          const price = line.unitPrice?.value;
          if (!quantity || !price || price.currency !== currency) return [];
          return [
            {
              description: line.description.value,
              quantity,
              unitPriceMinor: price.minor,
              currency: price.currency,
            },
          ];
        });
        if (lines.length) {
          try {
            purchaseOrderMatches = await purchaseOrderMatchesFn({
              data: {
                companyId: input.companyId,
                supplierName,
                currency,
                lines,
              },
            });
          } catch {
            // Matching is an advisory convenience. OCR and review remain usable if
            // the user lacks access to an eligible PO or the PO service is unavailable.
            purchaseOrderMatchWarning =
              "Purchase-order suggestions could not be verified. Check Purchases manually.";
          }
        }
      }
      if (can("purchases.view") && can("accounting.view") && supplierName) {
        try {
          accountSuggestions = await accountSuggestionsFn({
            data: {
              companyId: input.companyId,
              supplierName,
              descriptions: capture.extraction.lineItems
                .map((line) => line.description.value)
                .slice(0, 50),
            },
          });
        } catch {
          accountSuggestionWarning =
            "Ledger account suggestions could not be verified. Review the account manually.";
        }
      }
      if (can("purchases.view") && can("accounting.view") && capture.extraction.lineItems.length) {
        try {
          const documentDate = capture.extraction.issueDate?.value ?? null;
          taxSuggestions = await taxSuggestionsFn({
            data: {
              companyId: input.companyId,
              documentDate,
              lines: capture.extraction.lineItems.map((line) => {
                const rate = line.taxRate?.value;
                return {
                  description: line.description.value,
                  rateBps:
                    rate !== undefined && Number.isFinite(rate) && rate >= 0 && rate <= 100
                      ? Math.round(rate * 100)
                      : null,
                };
              }),
            },
          });
        } catch {
          taxSuggestionWarning =
            "Tax code suggestions could not be verified. Confirm the tax code and treatment manually.";
        }
      }
      const isSalesInvoice = capture.extraction.kind.value === "sales_invoice";
      const counterpartyName = isSalesInvoice
        ? capture.extraction.customer?.value
        : capture.extraction.supplier?.value;
      const canCheckDuplicates =
        (capture.extraction.kind.value === "bill" && can("purchases.view")) ||
        (isSalesInvoice && can("sales.view"));
      if (canCheckDuplicates && counterpartyName) {
        try {
          const duplicateResult = await duplicateSuggestionsFn({
            data: {
              companyId: input.companyId,
              counterpartyName,
              counterpartyType: isSalesInvoice ? "customer" : "supplier",
              reference: capture.extraction.reference?.value ?? null,
              date: capture.extraction.issueDate?.value ?? null,
              totalMinor: capture.extraction.total?.value.minor ?? null,
              currency: capture.extraction.total?.value.currency ?? currency ?? null,
            },
          });
          duplicateMatches = duplicateResult.matches;
          duplicateCounterpartyMatched = duplicateResult.counterpartyMatched;
          duplicateExpenseClaimsChecked = duplicateResult.expenseClaimsChecked;
          duplicateScanTruncated = duplicateResult.scanTruncated;
        } catch {
          duplicateSuggestionWarning =
            "Cross-workflow duplicate suggestions could not be verified. Check the related accounting records manually.";
        }
      }
      const extension = downloaded.fileName.toLowerCase().split(".").pop();
      const previewContentType =
        extension === "pdf"
          ? "application/pdf"
          : extension === "jpg" || extension === "jpeg"
            ? "image/jpeg"
            : "image/png";
      const arrayBuffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      return {
        ...capture,
        purchaseOrderMatches,
        purchaseOrderMatchWarning,
        accountSuggestions,
        accountSuggestionWarning,
        taxSuggestions,
        taxSuggestionWarning,
        duplicateMatches,
        duplicateCounterpartyMatched,
        duplicateExpenseClaimsChecked,
        duplicateScanTruncated,
        duplicateSuggestionWarning,
        statementReconciliation,
        statementReconciliationWarning,
        previewUrl: URL.createObjectURL(new Blob([arrayBuffer], { type: previewContentType })),
        previewContentType,
      };
    },
    onSuccess: (value, input) => {
      if (liveScope.current !== `${input.companyId}:${input.attachmentId}`) {
        URL.revokeObjectURL(value.previewUrl);
        return;
      }
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = value.previewUrl;
      setResult({
        status: "completed",
        source: "local",
        suggestions: value.suggestions,
        confidence: value.confidence,
        warnings: value.warnings,
        accountingExtraction: value.extraction,
        previewUrl: value.previewUrl,
        previewContentType: value.previewContentType,
        pageSizes: value.pageSizes,
        ...(value.purchaseOrderMatches ? { purchaseOrderMatches: value.purchaseOrderMatches } : {}),
        ...(value.purchaseOrderMatchWarning
          ? { purchaseOrderMatchWarning: value.purchaseOrderMatchWarning }
          : {}),
        ...(value.accountSuggestions ? { accountSuggestions: value.accountSuggestions } : {}),
        ...(value.accountSuggestionWarning
          ? { accountSuggestionWarning: value.accountSuggestionWarning }
          : {}),
        ...(value.taxSuggestions ? { taxSuggestions: value.taxSuggestions } : {}),
        ...(value.taxSuggestionWarning ? { taxSuggestionWarning: value.taxSuggestionWarning } : {}),
        ...(value.duplicateMatches ? { duplicateMatches: value.duplicateMatches } : {}),
        ...(value.duplicateCounterpartyMatched !== undefined
          ? { duplicateCounterpartyMatched: value.duplicateCounterpartyMatched }
          : {}),
        ...(value.duplicateExpenseClaimsChecked !== undefined
          ? { duplicateExpenseClaimsChecked: value.duplicateExpenseClaimsChecked }
          : {}),
        ...(value.duplicateScanTruncated !== undefined
          ? { duplicateScanTruncated: value.duplicateScanTruncated }
          : {}),
        ...(value.duplicateSuggestionWarning
          ? { duplicateSuggestionWarning: value.duplicateSuggestionWarning }
          : {}),
      });
      toast.success("Local extraction finished. Verify the suggestions before saving.");
    },
    onError: (error) => toast.error(friendlyAuthError(error)),
  });

  return (
    <section aria-label="Document OCR suggestions" className="space-y-3 rounded-lg border p-3">
      <div>
        <h4 className="flex items-center gap-2 font-semibold">
          <FileScan className="size-4" /> OCR and invoice field suggestions
        </h4>
        <p className="text-xs text-muted-foreground">
          Private local capture runs in this browser using bundled OCR/PDF assets. The document is
          not sent to an OCR provider. Optional Azure extraction is separate and requires consent.
        </p>
      </div>
      <div className="space-y-2 rounded-md border border-primary/20 bg-primary/5 p-3">
        <h5 className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4" /> Private local capture
        </h5>
        <p className="text-xs text-muted-foreground">
          Reads digital PDF text and uses local English OCR for scanned PDF pages and JPEG/PNG
          images. Up to 8 MB and 10 PDF pages. No document bytes are sent to an OCR provider.
        </p>
        <Button
          size="sm"
          type="button"
          disabled={localCapture.isPending || start.isPending || check.isPending}
          onClick={() => localCapture.mutate({ companyId, attachmentId })}
        >
          {localCapture.isPending ? (
            <Loader2 className="mr-1 size-4 animate-spin" />
          ) : (
            <FileScan className="mr-1 size-4" />
          )}
          {localCapture.isPending ? "Processing on this device…" : "Run local capture"}
        </Button>
      </div>
      <div className="space-y-3 rounded-md border p-3">
        <h5 className="text-sm font-semibold">Optional Azure extraction</h5>
        {available.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            Checking OCR configuration…
          </p>
        ) : available.isError ? (
          <QueryErrorState queries={[available]} title="Could not check OCR configuration" />
        ) : !available.isSuccess ? (
          <p role="status" className="text-sm text-muted-foreground">
            Checking OCR configuration…
          </p>
        ) : !available.data?.configured ? (
          <p role="status" className="text-sm text-muted-foreground">
            Azure is not configured. Local capture remains available.
          </p>
        ) : (
          <>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={start.isPending || Boolean(jobToken)}
                onChange={(event) => setConfirmed(event.target.checked)}
                className="mt-1"
              />
              I understand this document will be sent securely to the configured Azure Document
              Intelligence service for extraction.
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                type="button"
                disabled={!confirmed || start.isPending || Boolean(jobToken)}
                onClick={() => start.mutate({ companyId, attachmentId, consent: confirmed })}
              >
                {start.isPending ? (
                  <Loader2 className="mr-1 size-4 animate-spin" />
                ) : (
                  <FileScan className="mr-1 size-4" />
                )}
                Start Azure extraction
              </Button>
              {jobToken ? (
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  disabled={check.isPending}
                  onClick={() => check.mutate({ companyId, attachmentId, jobToken })}
                >
                  {check.isPending ? (
                    <Loader2 className="mr-1 size-4 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1 size-4" />
                  )}
                  Check Azure result
                </Button>
              ) : null}
              {jobToken ? (
                <Button
                  size="sm"
                  type="button"
                  variant="ghost"
                  disabled={check.isPending || start.isPending}
                  onClick={() => {
                    setJobToken(null);
                    setResult(null);
                    setConfirmed(false);
                  }}
                >
                  Start new Azure extraction
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
      {result?.status === "pending" ? (
        <p role="status" className="text-xs text-muted-foreground">
          Azure accepted the file. Check the result again once processing finishes.
        </p>
      ) : result?.status === "failed" ? (
        <p role="alert" className="text-xs text-destructive">
          {friendlyAuthError(result.message)}
        </p>
      ) : result?.status === "completed" ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Processing:{" "}
            {result.source === "local"
              ? "on this device (English OCR)"
              : "Azure Document Intelligence"}
            .
          </p>
          <div className="space-y-1 text-xs">
            {TITLES.map(([key, title]) => {
              const value = result.suggestions[key];
              if (value == null) return null;
              return (
                <p key={key}>
                  <strong>{title}:</strong> {String(value)}
                  {result.confidence[key] != null
                    ? ` · ${Math.round(result.confidence[key] * 100)}% model confidence`
                    : ""}
                </p>
              );
            })}
          </div>
          {result.source === "local" && result.previewUrl && result.previewContentType ? (
            <DocumentEvidenceMap
              fileUrl={result.previewUrl}
              contentType={result.previewContentType}
              extraction={result.accountingExtraction}
              {...(result.pageSizes ? { pageSizes: result.pageSizes } : {})}
            />
          ) : null}
          {result.warnings.map((warning) => (
            <p className="text-xs text-amber-700 dark:text-amber-400" key={warning}>
              {warning}
            </p>
          ))}
          {result.source === "local" &&
          can("purchases.view") &&
          result.accountingExtraction.kind.value === "supplier_statement" ? (
            result.accountingExtraction.kind.value === "supplier_statement" ? (
              <section
                aria-label="Supplier statement reconciliation"
                className="space-y-2 rounded-md border bg-background p-3"
              >
                <h5 className="text-sm font-semibold">Supplier statement reconciliation</h5>
                <p className="text-xs text-muted-foreground">
                  Compare extracted statement rows with this supplier’s bills, credit notes and
                  posted payments. Results are advisory and do not change accounting records.
                </p>
                {result.statementReconciliationWarning ? (
                  <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                    {result.statementReconciliationWarning}
                  </p>
                ) : result.statementReconciliation?.supplierMatched ? (
                  <>
                    {result.statementReconciliation.scanTruncated ? (
                      <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                        The supplier record scan reached its limit. Review the complete supplier
                        ledger before relying on this comparison.
                      </p>
                    ) : null}
                    <p className="text-xs">
                      {
                        result.statementReconciliation.lines.filter(
                          (line) => line.status === "matched",
                        ).length
                      }{" "}
                      matched ·{" "}
                      {
                        result.statementReconciliation.lines.filter(
                          (line) => line.status === "probable_match",
                        ).length
                      }{" "}
                      probable ·{" "}
                      {
                        result.statementReconciliation.lines.filter(
                          (line) => line.status === "missing_in_books",
                        ).length
                      }{" "}
                      not found ·{" "}
                      {
                        result.statementReconciliation.lines.filter(
                          (line) => line.status === "amount_mismatch",
                        ).length
                      }{" "}
                      amount mismatch ·{" "}
                      {
                        result.statementReconciliation.lines.filter(
                          (line) => line.status === "ambiguous_match",
                        ).length
                      }{" "}
                      ambiguous · {result.statementReconciliation.notOnStatement.length} records
                      absent from statement
                    </p>
                    <ul className="space-y-2">
                      {result.statementReconciliation.lines.map((line, index) => (
                        <li
                          key={`${line.statement.reference ?? line.statement.date}-${index}`}
                          className="rounded border p-2 text-xs"
                        >
                          <strong>{line.statement.reference ?? line.statement.description}</strong>
                          <span>
                            {" "}
                            · {line.statement.date} · {line.statement.currency}{" "}
                            {formatMinorCurrency(
                              line.statement.totalMinor,
                              line.statement.currency,
                            )}
                          </span>
                          {line.record ? (
                            <p
                              className={`mt-1 ${line.status === "amount_mismatch" ? "text-amber-700 dark:text-amber-400" : ""}`}
                            >
                              {line.status === "amount_mismatch"
                                ? "Reference found, amount differs"
                                : line.status === "matched"
                                  ? "Matched"
                                  : "Probable match"}{" "}
                              ({Math.round(line.confidence * 100)}%):{" "}
                              <a
                                className="underline underline-offset-2"
                                href={supplierRecordPath(line.record.entryKind, line.record.id)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {supplierRecordLabel(line.record.entryKind)}{" "}
                                {line.record.reference ?? line.record.id.slice(0, 8)}
                              </a>
                              {line.status === "amount_mismatch"
                                ? ` · books ${line.record.currency} ${formatMinorCurrency(line.record.totalMinor, line.record.currency)}`
                                : null}
                            </p>
                          ) : (
                            <p className="mt-1 text-amber-700 dark:text-amber-400">
                              {line.status === "ambiguous_match"
                                ? "Multiple supplier records fit this reference and amount; review them manually."
                                : "No corresponding supplier record found; check reference, amount, and date."}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                    {result.statementReconciliation.notOnStatement.length ? (
                      <div className="space-y-1 border-t pt-2">
                        <p className="text-xs font-medium">
                          Supplier records not listed on this statement
                        </p>
                        {result.statementReconciliation.notOnStatement.map((record) => (
                          <p key={`${record.entryKind}:${record.id}`} className="text-xs">
                            <a
                              className="underline underline-offset-2"
                              href={supplierRecordPath(record.entryKind, record.id)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              {record.reference ??
                                `${supplierRecordLabel(record.entryKind)} ${record.id.slice(0, 8)}`}
                            </a>
                            {` · ${record.date} · ${record.currency} ${formatMinorCurrency(record.totalMinor, record.currency)}`}
                          </p>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : result.statementReconciliation ? (
                  <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                    {result.statementReconciliation.scanTruncated
                      ? "Supplier records exceed the safe matching limit, so no comparison was run. Confirm the supplier manually."
                      : "Supplier identity was not unique enough to compare. Confirm the supplier manually."}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Extracted statement rows, supplier identity and currency are required before
                    comparison.
                  </p>
                )}
              </section>
            ) : null
          ) : null}
          {result.source === "local" &&
          can("purchases.view") &&
          result.accountingExtraction.kind.value !== "supplier_statement" ? (
            <section
              aria-label="Purchase order match suggestions"
              className="space-y-2 rounded-md border bg-background p-3"
            >
              <h5 className="text-sm font-semibold">Purchase order suggestions</h5>
              <p className="text-xs text-muted-foreground">
                Read-only comparison with approved, active supplier orders in this company.
                Suggestions do not change an order, bill, approval, or accounting entry.
              </p>
              {result.purchaseOrderMatchWarning ? (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  {result.purchaseOrderMatchWarning}
                </p>
              ) : result.purchaseOrderMatches?.length ? (
                <ul className="space-y-2">
                  {result.purchaseOrderMatches.map((match) => (
                    <li key={match.orderId} className="rounded border p-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong>
                          {match.orderNumber || "Purchase order"} · {match.supplierName}
                        </strong>
                        <span className="capitalize">{match.matchStatus.replace("_", " ")}</span>
                      </div>
                      <p className="text-muted-foreground">
                        {match.mode === "three_way" ? "Three-way" : "Two-way"} match ·{" "}
                        {match.matchedLines}/{match.invoiceLines} lines · supplier confidence{" "}
                        {Math.round(match.supplierConfidence * 100)}% ·{" "}
                        {formatMinorCurrency(match.totalMinor, match.currency)}
                      </p>
                      {match.exceptions.length ? (
                        <ul className="mt-1 list-inside list-disc text-amber-700 dark:text-amber-400">
                          {match.exceptions.map((exception) => (
                            <li key={exception}>{exception}</li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : result.purchaseOrderMatches ? (
                <p className="text-xs text-muted-foreground">
                  No eligible approved order matched the extracted supplier, currency, and line
                  details.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Supplier, currency, quantity, and unit price must be extracted to compare approved
                  orders.
                </p>
              )}
            </section>
          ) : null}
          {result.source === "local" && can("purchases.view") && can("accounting.view") ? (
            <section
              aria-label="Ledger account suggestions"
              className="space-y-2 rounded-md border bg-background p-3"
            >
              <h5 className="text-sm font-semibold">Supplier coding suggestions</h5>
              <p className="text-xs text-muted-foreground">
                Ranked from this company’s posted supplier bills. These are review suggestions, not
                saved coding or calibrated model probabilities.
              </p>
              {result.accountSuggestionWarning ? (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  {result.accountSuggestionWarning}
                </p>
              ) : result.accountSuggestions?.supplier ? (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">
                    Supplier match: {result.accountSuggestions.supplier.displayName} · name score{" "}
                    {Math.round(result.accountSuggestions.supplier.confidence * 100)}%
                  </p>
                  <ul className="space-y-2">
                    {result.accountSuggestions.lines.map((line, index) => (
                      <li
                        key={`${line.description}-${index}`}
                        className="rounded border p-2 text-xs"
                      >
                        <strong>{line.description}</strong>
                        {line.candidates.length ? (
                          <ol className="mt-1 list-inside list-decimal space-y-1">
                            {line.candidates.map((candidate) => (
                              <li key={candidate.accountId}>
                                {candidate.label} · {candidate.acceptedCount} posted line(s) ·
                                history score {Math.round(candidate.confidence * 100)}%
                                {candidate.reasons.length ? (
                                  <span className="block pl-4 text-muted-foreground">
                                    {candidate.reasons.join(" · ")}
                                  </span>
                                ) : null}
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p className="mt-1 text-muted-foreground">
                            No usable posted coding history for this line.
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : result.accountSuggestions ? (
                <p className="text-xs text-muted-foreground">
                  Supplier identity is ambiguous or no active supplier matched closely enough.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  A supplier and invoice line description are needed to rank prior posted coding.
                </p>
              )}
            </section>
          ) : null}
          {result.source === "local" && can("purchases.view") && can("accounting.view") ? (
            <section
              aria-label="Tax code suggestions"
              className="space-y-2 rounded-md border bg-background p-3"
            >
              <h5 className="text-sm font-semibold">Purchase tax code suggestions</h5>
              <p className="text-xs text-muted-foreground">
                Compared with this company’s purchase tax codes effective on the extracted document
                date and configured for its jurisdiction. Verify the date and treatment; suggestions
                never set a code or tax treatment.
              </p>
              {result.taxSuggestionWarning ? (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  {result.taxSuggestionWarning}
                </p>
              ) : result.taxSuggestions?.length ? (
                <ul className="space-y-2">
                  {result.taxSuggestions.map((line, index) => (
                    <li key={`${line.description}-${index}`} className="rounded border p-2 text-xs">
                      <strong>{line.description}</strong>
                      {line.status === "suggested" && line.candidates[0] ? (
                        <p className="mt-1">
                          Candidate: {line.candidates[0].code} · {line.candidates[0].name} ·{" "}
                          {line.candidates[0].rateBps / 100}% · {line.candidates[0].treatment}
                          {line.candidates[0].isRecoverable
                            ? " · recoverable"
                            : " · non-recoverable"}
                        </p>
                      ) : line.status === "choice_required" ? (
                        <p className="mt-1 text-amber-700 dark:text-amber-400">
                          Multiple effective codes match {line.rateBps! / 100}%; choose and verify
                          the treatment manually:{" "}
                          {line.candidates
                            .map((code) => `${code.code} (${code.treatment})`)
                            .join(", ")}
                          .
                        </p>
                      ) : (
                        <p className="mt-1 text-muted-foreground">
                          {line.status === "rate_missing"
                            ? "A line-level tax rate was not extracted."
                            : line.status === "date_required"
                              ? "A verified document date is required to check effective tax rates."
                              : line.status === "treatment_required"
                                ? "A zero rate is not enough to distinguish exempt, zero-rated, outside-scope, no-tax, or reverse-charge treatment."
                                : "No active purchase tax code matches this rate, date, and jurisdiction."}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Extracted line items are needed before comparing purchase tax codes.
                </p>
              )}
            </section>
          ) : null}
          {result.source === "local" &&
          ((result.accountingExtraction.kind.value === "bill" && can("purchases.view")) ||
            (result.accountingExtraction.kind.value === "sales_invoice" && can("sales.view"))) ? (
            <section
              aria-label="Cross-workflow duplicate suggestions"
              className="space-y-2 rounded-md border bg-background p-3"
            >
              <h5 className="text-sm font-semibold">Possible existing accounting records</h5>
              <p className="text-xs text-muted-foreground">
                Checks this{" "}
                {result.accountingExtraction.kind.value === "sales_invoice"
                  ? "customer’s active sales invoices"
                  : "supplier’s active bills and purchase expenses"}
                {result.accountingExtraction.kind.value === "bill" &&
                result.duplicateExpenseClaimsChecked
                  ? " plus expense claims visible to you"
                  : ""}{" "}
                by document reference or exact currency, amount and date. Treat matches as review
                signals, not proof.
              </p>
              {result.duplicateScanTruncated ? (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  The scan reached its record limit; review the full related accounting lists before
                  proceeding.
                </p>
              ) : null}
              {result.duplicateSuggestionWarning ? (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  {result.duplicateSuggestionWarning}
                </p>
              ) : result.duplicateMatches?.length ? (
                <ul className="space-y-2">
                  {result.duplicateMatches.map((match) => (
                    <li
                      key={`${match.entityType}-${match.matchKey}`}
                      className="rounded border p-2 text-xs"
                    >
                      <a
                        className="font-medium underline underline-offset-2"
                        href={
                          match.entityType === "purchase_bill"
                            ? `/purchases/bills/${match.documentId}`
                            : match.entityType === "purchase_expense"
                              ? `/purchases/expenses/${match.documentId}`
                              : match.entityType === "expense_claim_line"
                                ? `/expense-management/claims/${match.documentId}`
                                : `/sales/invoices/${match.documentId}`
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        {match.entityType === "purchase_bill"
                          ? "Supplier bill"
                          : match.entityType === "purchase_expense"
                            ? "Purchase expense"
                            : match.entityType === "expense_claim_line"
                              ? "Expense claim"
                              : "Sales invoice"}
                      </a>
                      <span>
                        {match.reference ? ` · ${match.reference}` : ""} · {match.date} ·{" "}
                        {match.currency} {formatMinorCurrency(match.totalMinor, match.currency)}
                      </span>
                      <p className="mt-1 text-muted-foreground">
                        Signal:{" "}
                        {match.reasons.includes("counterparty_reference")
                          ? "same customer or supplier document reference"
                          : "same counterparty, currency, amount and date"}
                        .
                      </p>
                    </li>
                  ))}
                </ul>
              ) : result.duplicateCounterpartyMatched === false ? (
                <p className="text-xs text-muted-foreground">
                  Customer or supplier recognition was not unique, so accounting record matching was
                  skipped.
                </p>
              ) : result.duplicateScanTruncated ? (
                <p role="status" className="text-xs text-amber-700 dark:text-amber-400">
                  No likely match appeared in the bounded scan, and older records may be outside the
                  checked range.
                </p>
              ) : result.duplicateMatches ? (
                <p className="text-xs text-muted-foreground">
                  No matching active invoices or related accounting records were found.
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  A recognised customer or supplier and a supported document classification are
                  needed to check for matches.
                </p>
              )}
            </section>
          ) : null}
          <div
            className="space-y-2 rounded-md bg-muted/40 p-3"
            aria-label="StreakBooks extraction evidence"
          >
            <h5 className="text-sm font-semibold">StreakBooks accounting analysis</h5>
            <p className="text-xs text-muted-foreground">
              OCR output was normalized to the StreakBooks IDP evidence model. Check each suggestion
              against its page evidence.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["Document type", result.accountingExtraction.kind],
                  ["Supplier", result.accountingExtraction.supplier],
                  ["Customer", result.accountingExtraction.customer],
                  ["Reference", result.accountingExtraction.reference],
                  ["Issue date", result.accountingExtraction.issueDate],
                  ["Due date", result.accountingExtraction.dueDate],
                  ["Currency", result.accountingExtraction.currency],
                  ["Subtotal", result.accountingExtraction.subtotal],
                  ["Tax", result.accountingExtraction.taxTotal],
                  ["Total", result.accountingExtraction.total],
                ] as const
              ).map(([label, field]) =>
                field ? (
                  <div key={label} className="rounded border bg-background p-2 text-xs">
                    <strong>{label}:</strong>{" "}
                    {typeof field.value === "object" && field.value !== null
                      ? JSON.stringify(field.value)
                      : String(field.value)}
                    <span className="ml-1 text-muted-foreground">
                      {Math.round(field.confidence * 100)}% · {field.method}
                    </span>
                    {field.evidence.map((evidence, index) => (
                      <p key={`${label}-${index}`} className="mt-1 text-muted-foreground">
                        Page {evidence.page}: “{evidence.text}”
                      </p>
                    ))}
                  </div>
                ) : null,
              )}
            </div>
            {result.accountingExtraction.taxRates.length ? (
              <p className="text-xs">
                <strong>Detected tax rates:</strong>{" "}
                {result.accountingExtraction.taxRates
                  .map((taxRate) => `${taxRate.value}% (${Math.round(taxRate.confidence * 100)}%)`)
                  .join(", ")}
              </p>
            ) : null}
            <div className="space-y-2">
              <h6 className="text-xs font-semibold">
                Line items ({result.accountingExtraction.lineItems.length})
              </h6>
              {result.accountingExtraction.lineItems.length ? (
                <div className="overflow-x-auto rounded border bg-background">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40">
                      <tr>
                        <th scope="col" className="p-2">
                          Description and evidence
                        </th>
                        <th scope="col" className="p-2">
                          Quantity
                        </th>
                        <th scope="col" className="p-2">
                          Unit price
                        </th>
                        <th scope="col" className="p-2">
                          Line total
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.accountingExtraction.lineItems.map((item, index) => (
                        <tr
                          key={`${item.description.value}-${index}`}
                          className="border-b last:border-0"
                        >
                          <td className="p-2">
                            <span>{item.description.value}</span>
                            <span className="ml-1 text-muted-foreground">
                              {Math.round(item.description.confidence * 100)}%
                            </span>
                            {item.description.evidence.map((evidence, evidenceIndex) => (
                              <span
                                key={`${index}-${evidenceIndex}`}
                                className="block text-muted-foreground"
                              >
                                Page {evidence.page}: {evidence.text}
                              </span>
                            ))}
                          </td>
                          <td className="p-2">{item.quantity?.value ?? "—"}</td>
                          <td className="p-2">
                            {item.unitPrice
                              ? `${item.unitPrice.value.currency} ${item.unitPrice.value.minor}`
                              : "—"}
                          </td>
                          <td className="p-2">
                            {item.gross
                              ? `${item.gross.value.currency} ${item.gross.value.minor}`
                              : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No line items were confidently identified. Check the document manually.
                </p>
              )}
            </div>
            {result.accountingExtraction.exceptions.length ? (
              <ul className="list-inside list-disc text-xs text-amber-700 dark:text-amber-400">
                {result.accountingExtraction.exceptions.map((exception) => (
                  <li key={exception.code}>{exception.message}</li>
                ))}
              </ul>
            ) : null}
          </div>
          <Button
            size="sm"
            type="button"
            variant="outline"
            onClick={() => onApply(result.suggestions)}
          >
            Fill blank review fields
          </Button>
          <p className="text-xs text-muted-foreground">
            Suggestions may be incorrect. Inspect the original, correct any fields, then select Save
            review. This action never saves automatically.
          </p>
        </div>
      ) : null}
    </section>
  );
}
