import { useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PageHeader, type Crumb } from "@/components/common/states";
import { cn } from "@/lib/utils";

/**
 * Shared record/detail workspace: action header, optional related tiles, body tabs,
 * and a contextual insight rail. Backends and posting rules remain outside this shell.
 */
export function RecordWorkspace({
  title,
  description,
  breadcrumbs,
  meta,
  actions,
  related,
  timeline,
  insights,
  documentPreview,
  onCloseDocumentPreview,
  children,
  className,
}: {
  title: string;
  description?: string;
  breadcrumbs?: Crumb[];
  meta?: ReactNode;
  actions?: ReactNode;
  related?: ReactNode;
  timeline?: ReactNode;
  insights?: ReactNode;
  documentPreview?: ReactNode;
  onCloseDocumentPreview?: () => void;
  children: ReactNode;
  className?: string;
}) {
  const [previewWidth, setPreviewWidth] = useState(42);
  return (
    <section
      data-slot="record-workspace"
      aria-label={title}
      className={cn("lb-record-workspace flex min-w-0 flex-col gap-4", className)}
    >
      <PageHeader
        title={title}
        {...(description !== undefined ? { description } : {})}
        {...(breadcrumbs !== undefined ? { breadcrumbs } : {})}
        {...(meta !== undefined ? { meta } : {})}
        {...(actions !== undefined ? { actions } : {})}
      />
      {related}
      <div
        className={cn(
          "grid min-w-0 gap-4",
          documentPreview && "lg:grid-cols-[minmax(0,1fr)_minmax(0,var(--document-preview-width))]",
        )}
        style={{ "--document-preview-width": `${previewWidth}%` } as CSSProperties}
      >
        <div
          className={cn(
            "lb-record-workspace-body grid min-w-0 gap-4",
            insights && !documentPreview ? "xl:grid-cols-[minmax(0,1fr)_18rem]" : undefined,
          )}
        >
          <div className="lb-record-workspace-main flex min-w-0 flex-col gap-4">
            {children}
            {timeline}
          </div>
          {insights ? (
            <aside
              className="lb-insight-rail min-w-0 rounded-xl border border-border/70 bg-card/60 p-4"
              aria-label="Contextual insights"
            >
              {insights}
            </aside>
          ) : null}
        </div>
        {documentPreview ? (
          <aside
            aria-label="Document preview workspace"
            className="min-w-0 self-start rounded-xl border bg-card p-2 print:hidden lg:sticky lg:top-4"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Document preview</h2>
              {onCloseDocumentPreview ? (
                <Button type="button" size="sm" variant="ghost" onClick={onCloseDocumentPreview}>
                  Hide preview
                </Button>
              ) : null}
            </div>
            <label className="mb-2 hidden items-center gap-2 text-xs text-muted-foreground lg:flex">
              Preview width
              <input
                type="range"
                min={30}
                max={60}
                step={1}
                value={previewWidth}
                onChange={(event) => setPreviewWidth(Number(event.target.value))}
                className="min-w-0 flex-1"
              />
              <span>{previewWidth}%</span>
            </label>
            {documentPreview}
          </aside>
        ) : null}
      </div>
    </section>
  );
}
