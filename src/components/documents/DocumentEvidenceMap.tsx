import { useEffect, useMemo, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";
import type { RenderTask } from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Button } from "@/components/ui/button";
import { formatExtractedValue } from "@/lib/documents/idp/display";
import type { OcrSuggestions } from "@/lib/documents/ocr-model";
import type { InvoiceExtraction, Region } from "@/lib/documents/idp/types";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Evidence = { page: number; text: string; region?: Region };
type EvidenceField = { value: unknown; confidence: number; method: string; evidence: Evidence[] };
type MapItem = {
  id: string;
  label: string;
  value: string;
  confidence: number;
  method: string;
  evidence: Evidence[];
};

function display(value: unknown): string {
  return formatExtractedValue(value);
}

function mapItems(extraction: InvoiceExtraction): MapItem[] {
  const items: MapItem[] = [];
  const add = (label: string, field: EvidenceField | undefined) => {
    if (field?.evidence.length)
      items.push({
        id: label,
        label,
        value: display(field.value),
        confidence: field.confidence,
        method: field.method,
        evidence: field.evidence,
      });
  };
  add("Document type", extraction.kind);
  add("Supplier", extraction.supplier);
  add("Reference", extraction.reference);
  add("Issue date", extraction.issueDate);
  add("Due date", extraction.dueDate);
  add("Currency", extraction.currency);
  add("Subtotal", extraction.subtotal);
  add("Tax total", extraction.taxTotal);
  add("Total", extraction.total);
  extraction.taxRates.forEach((field, index) => add(`Tax rate ${index + 1}`, field));
  extraction.lineItems.forEach((line, index) => {
    const prefix = `Line ${index + 1}`;
    add(`${prefix} description`, line.description);
    add(`${prefix} quantity`, line.quantity);
    add(`${prefix} unit price`, line.unitPrice);
    add(`${prefix} tax`, line.tax);
    add(`${prefix} line total`, line.gross);
  });
  return items;
}

export function DocumentEvidenceMap({
  fileUrl,
  contentType,
  extraction,
  pageSizes,
  suggestionForField,
  onApplyField,
}: {
  fileUrl: string;
  contentType: string | null;
  extraction: InvoiceExtraction;
  pageSizes?: Array<{ width: number; height: number }>;
  suggestionForField?: (label: string) => OcrSuggestions | null;
  onApplyField?: (suggestions: OcrSuggestions) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const items = useMemo(() => mapItems(extraction), [extraction]);
  const pageCount = Math.max(
    1,
    pageSizes?.length ?? 0,
    ...items.flatMap((item) => item.evidence.map((evidence) => evidence.page)),
  );
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
    setSelectedId(null);
  }, [fileUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let loadingTask: pdfjs.PDFDocumentLoadingTask | undefined;
    let renderTask: RenderTask | undefined;
    setLoading(true);
    setError(null);
    setDimensions({ width: 0, height: 0 });

    const render = async () => {
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Could not prepare the evidence preview canvas.");
      if (contentType === "application/pdf" || fileUrl.toLowerCase().includes(".pdf")) {
        loadingTask = pdfjs.getDocument({ url: fileUrl, isEvalSupported: false, enableXfa: false });
        const document = await loadingTask.promise;
        if (cancelled) return;
        if (page > document.numPages)
          throw new Error("The requested evidence page is unavailable.");
        const pdfPage = await document.getPage(page);
        if (cancelled) return;
        const scaleOne = pdfPage.getViewport({ scale: 1 });
        // Always render at a readable resolution. Evidence coordinates may be in another unit
        // (Azure reports PDF pages in inches); the overlay below maps them separately.
        const scale = Math.min(2, 2400 / Math.max(scaleOne.width, scaleOne.height));
        const viewport = pdfPage.getViewport({ scale });
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        renderTask = pdfPage.render({ canvas, viewport, background: "#ffffff" });
        await renderTask.promise;
      } else {
        const image = new Image();
        image.referrerPolicy = "no-referrer";
        image.src = fileUrl;
        await image.decode();
        if (cancelled) return;
        const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.ceil(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.ceil(image.naturalHeight * scale));
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
      }
      // Overlay coordinate space: the page size the evidence was measured in, when known.
      const measured = pageSizes?.[page - 1];
      if (!cancelled)
        setDimensions(
          measured?.width && measured.height
            ? { width: measured.width, height: measured.height }
            : { width: canvas.width, height: canvas.height },
        );
    };

    void render()
      .catch((cause: unknown) => {
        if (!cancelled)
          setError(cause instanceof Error ? cause.message : "Could not render document evidence.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      void loadingTask?.destroy();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [contentType, fileUrl, page, pageCount, pageSizes]);

  const pageItems = items.flatMap((item) =>
    item.evidence.flatMap((evidence, index) =>
      evidence.page === page && evidence.region
        ? [
            {
              id: `${item.id}:${index}`,
              label: item.label,
              text: evidence.text,
              region: evidence.region,
            },
          ]
        : [],
    ),
  );

  return (
    <section aria-label="Visual extraction map" className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h5 className="text-sm font-semibold">Visual extraction map</h5>
          <p className="text-xs text-muted-foreground">
            Select a field to highlight the source region used for its suggestion.
          </p>
        </div>
        {pageCount > 1 ? (
          <div className="flex items-center gap-2" aria-label="Evidence page navigation">
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <span className="text-xs" aria-live="polite">
              Page {page} of {pageCount}
            </span>
            <Button
              size="sm"
              variant="outline"
              type="button"
              disabled={page >= pageCount}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,0.8fr)]">
        <div
          className="overflow-auto rounded-md border bg-muted/20 p-2"
          aria-label={`Document page ${page}`}
        >
          {loading ? (
            <p role="status" className="p-4 text-sm text-muted-foreground">
              Rendering source page…
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="p-4 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className={`relative mx-auto w-fit max-w-full ${error ? "hidden" : ""}`}>
            <canvas
              ref={canvasRef}
              className="block max-h-[38rem] max-w-full bg-white"
              aria-label={`Original document page ${page}`}
            />
            {dimensions.width && dimensions.height ? (
              <svg
                className="pointer-events-none absolute inset-0 h-full w-full"
                viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={`${pageItems.length} extraction regions on page ${page}`}
              >
                {pageItems.map((item) => {
                  const points = item.region.polygon
                    .map((point) => `${point.x},${point.y}`)
                    .join(" ");
                  const selected = item.id === selectedId;
                  return (
                    <polygon
                      key={item.id}
                      points={points}
                      fill={selected ? "rgba(249, 115, 22, 0.28)" : "rgba(20, 184, 166, 0.16)"}
                      stroke={selected ? "#ea580c" : "#0f766e"}
                      strokeWidth={selected ? 3 : 1.5}
                      // Evidence may be measured in inches (Azure) or pixels (local OCR):
                      // keep outlines a constant screen width whatever the unit.
                      vectorEffect="non-scaling-stroke"
                    >
                      <title>
                        {item.label}: {item.text}
                      </title>
                    </polygon>
                  );
                })}
              </svg>
            ) : null}
          </div>
          {!loading && !error && pageItems.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              No positioned evidence is available for this page.
            </p>
          ) : null}
        </div>
        <div
          className="max-h-[42rem] space-y-2 overflow-auto"
          aria-label="Extracted fields and evidence"
        >
          {items.map((item) => {
            const suggestion = suggestionForField?.(item.label);
            return (
              <div key={item.id} className="rounded-md border bg-background p-2 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <strong>{item.label}</strong>
                  <span className="text-muted-foreground">
                    {Math.round(item.confidence * 100)}%
                  </span>
                </div>
                <p className="mt-1 break-words">{item.value}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">Method: {item.method}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {item.evidence.map((evidence, index) => (
                    <Button
                      key={`${item.id}-${index}`}
                      size="sm"
                      type="button"
                      variant={selectedId === `${item.id}:${index}` ? "secondary" : "outline"}
                      className="h-7 px-2 text-[11px]"
                      onClick={() => {
                        setPage(evidence.page);
                        setSelectedId(`${item.id}:${index}`);
                      }}
                    >
                      Page {evidence.page} source
                    </Button>
                  ))}
                </div>
                {suggestion && onApplyField ? (
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    className="mt-2 h-7 px-2 text-[11px]"
                    onClick={() => onApplyField(suggestion)}
                  >
                    Fill blank review field
                  </Button>
                ) : null}
              </div>
            );
          })}
          {!items.length ? (
            <p className="text-xs text-muted-foreground">No fields include source evidence.</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
