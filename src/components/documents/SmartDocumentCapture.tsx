import { useRef, useState } from "react";
import { FileScan, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { fromMinorUnits } from "@/lib/accounting/money";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { LocalCaptureResult } from "@/lib/documents/idp/local-capture";
import type { SupplierProfile } from "@/lib/documents/idp/types";
import type { IdpRule } from "@/lib/documents/idp/rules";
import { LOCAL_OCR_LANGUAGES, type LocalOcrLanguage } from "@/lib/documents/idp/ocr-languages";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const MAX_CAPTURE_BYTES = 8 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);

export function SmartDocumentCapture({
  onApply,
  supplierProfiles = [],
  rules = [],
  disabled = false,
  label = "Upload document",
}: {
  onApply: (file: File, result: LocalCaptureResult) => void | Promise<void>;
  supplierProfiles?: SupplierProfile[];
  rules?: IdpRule[];
  disabled?: boolean;
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<LocalCaptureResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState<LocalOcrLanguage>("eng");

  async function inspect(next: File | undefined) {
    if (!next) return;
    const type = next.type.toLowerCase();
    if (!ACCEPTED_TYPES.has(type) || next.size > MAX_CAPTURE_BYTES) {
      toast.error("Choose a PDF, JPEG or PNG up to 8 MB.");
      return;
    }
    setFile(next);
    setResult(null);
    setOpen(true);
    setBusy(true);
    try {
      const { runLocalDocumentCapture } = await import("@/lib/documents/idp/local-capture");
      const captured = await runLocalDocumentCapture({
        bytes: new Uint8Array(await next.arrayBuffer()),
        fileName: next.name,
        contentType: type,
        supplierProfiles,
        rules,
        languageHints: language === "eng" ? [] : [language],
      });
      setResult(captured);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not read this document.");
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!file || !result) return;
    setBusy(true);
    try {
      await onApply(file, result);
      setOpen(false);
      setFile(null);
      setResult(null);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not add the document to this draft.",
      );
    } finally {
      setBusy(false);
    }
  }

  const fields = result
    ? [
        ["Document type", result.suggestions.documentType],
        ["Supplier", result.suggestions.supplierName],
        ["Reference", result.suggestions.reference],
        ["Document date", result.suggestions.documentDate],
        ["Currency", result.suggestions.currencyCode],
        ["Total (minor units)", result.suggestions.totalMinor],
      ].filter(([, value]) => value !== undefined && value !== null && value !== "")
    : [];

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        className="sr-only"
        aria-label="Choose a document to capture"
        onChange={(event) => {
          void inspect(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      <div className="inline-flex flex-wrap items-center gap-2">
        <Select
          value={language}
          disabled={disabled}
          onValueChange={(value: LocalOcrLanguage) => setLanguage(value)}
        >
          <SelectTrigger className="h-9 w-[132px]" aria-label="OCR document language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {/* lookup-fixed-enum: Supported OCR language choices are a small fixed list. */}
            {LOCAL_OCR_LANGUAGES.map((option) => (
              <SelectItem key={option.code} value={option.code}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
        >
          <FileScan className="mr-1.5 size-4" />
          {label}
        </Button>
      </div>
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="size-5 text-primary" /> Smart document capture
            </DialogTitle>
            <DialogDescription>
              {file?.name ?? "Review the extracted fields before they are added to this draft."}{" "}
              Capture runs locally in this browser. The original is attached only when you save.
            </DialogDescription>
          </DialogHeader>
          {busy ? (
            <div className="flex items-center gap-3 rounded-xl border bg-muted/30 p-5 text-sm">
              <Loader2 className="size-4 animate-spin" /> Reading document and matching accounting
              fields…
            </div>
          ) : result ? (
            <div className="space-y-4">
              {fields.length ? (
                <dl className="grid gap-2 sm:grid-cols-2">
                  {fields.map(([labelText, value]) => {
                    const key =
                      labelText === "Total (minor units)"
                        ? "totalMinor"
                        : labelText === "Document type"
                          ? "documentType"
                          : labelText === "Document date"
                            ? "documentDate"
                            : labelText === "Currency"
                              ? "currencyCode"
                              : labelText === "Supplier"
                                ? "supplierName"
                                : "reference";
                    const confidence = result.confidence[key];
                    return (
                      <div key={labelText} className="rounded-lg border bg-card p-3">
                        <dt className="text-xs text-muted-foreground">{labelText}</dt>
                        <dd className="mt-1 break-words text-sm font-medium">{String(value)}</dd>
                        {confidence !== undefined ? (
                          <dd className="mt-1 text-xs text-muted-foreground">
                            {Math.round(confidence * 100)}% field confidence
                          </dd>
                        ) : null}
                      </div>
                    );
                  })}
                </dl>
              ) : (
                <p className="rounded-lg border bg-muted/30 p-3 text-sm">
                  No reliable header fields were detected. You can still attach this file to the
                  draft.
                </p>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {result.extraction.lineItems.length} line item
                  {result.extraction.lineItems.length === 1 ? "" : "s"} detected
                </span>
                <span>
                  {result.pageSizes.length} page{result.pageSizes.length === 1 ? "" : "s"}
                </span>
              </div>
              {result.ruleResult.appliedRuleIds.length ? (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                  <p className="font-medium">Organisation rule suggestions</p>
                  <ul className="mt-1 list-inside list-disc space-y-1 text-muted-foreground">
                    {result.ruleResult.glAccountId ? (
                      <li>Suggested ledger account: {result.ruleResult.glAccountId}</li>
                    ) : null}
                    {result.ruleResult.taxRate !== undefined ? (
                      <li>Suggested tax rate: {result.ruleResult.taxRate}%</li>
                    ) : null}
                    {result.ruleResult.exceptions.map((item) => (
                      <li key={item.code}>{item.message}</li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Suggestions are for review only and do not change coding or tax automatically.
                  </p>
                </div>
              ) : null}
              {result.extraction.lineItems.length ? (
                <div className="max-h-64 overflow-auto rounded-lg border">
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">Extracted document line items for review</caption>
                    <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Description
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          Qty
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          Unit price
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          Confidence
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {result.extraction.lineItems.slice(0, 25).map((item, index) => (
                        <tr key={`${index}-${item.description.value}`}>
                          <th scope="row" className="max-w-56 px-3 py-2 font-normal">
                            <span className="block truncate">{item.description.value}</span>
                          </th>
                          <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                            {item.quantity?.value ?? "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                            {item.unitPrice
                              ? `${item.unitPrice.value.currency} ${fromMinorUnits(item.unitPrice.value.minor, item.unitPrice.value.currency)}`
                              : "Review"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right text-xs text-muted-foreground tabular-nums">
                            {Math.round(item.description.confidence * 100)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {result.extraction.lineItems.length > 25 ? (
                    <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                      Showing the first 25 of {result.extraction.lineItems.length} detected rows.
                    </p>
                  ) : null}
                </div>
              ) : null}
              {result.warnings.length ? (
                <div
                  role="status"
                  className="rounded-lg border border-amber-300/60 bg-amber-50/60 p-3 text-sm text-amber-950 dark:bg-amber-950/20 dark:text-amber-100"
                >
                  <p className="font-medium">Review needed</p>
                  <ul className="mt-1 list-inside list-disc space-y-1">
                    {result.warnings.slice(0, 4).map((warning, index) => (
                      <li key={`${index}-${warning}`}>{warning}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                These are suggestions. Confirm the supplier, coding, tax and amounts in the draft
                before saving.
              </p>
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy || !result} onClick={() => void apply()}>
              {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
              Add to draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
