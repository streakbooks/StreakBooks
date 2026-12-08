import { useEffect, useRef, useState } from "react";

const MAX_PREVIEW_PAGES = 3;
const TARGET_WIDTH = 1000;

/**
 * Renders the first pages of a private PDF to canvases with PDF.js (scripting and eval disabled).
 * Replaces a sandboxed iframe: Chrome refuses to show PDFs inside sandboxed frames, which left a
 * broken-file icon, while dropping the sandbox would let the browser's PDF viewer run in our origin.
 */
export function PdfCanvasPreview({
  url,
  title,
  className,
}: {
  url: string;
  title: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<
    { status: "loading" } | { status: "ready"; shown: number; total: number } | { status: "error" }
  >({ status: "loading" });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let destroy: (() => Promise<void>) | undefined;
    setState({ status: "loading" });
    container.replaceChildren();

    const render = async () => {
      const [pdfjs, worker] = await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const task = pdfjs.getDocument({ url, isEvalSupported: false, enableXfa: false });
      destroy = () => task.destroy();
      const pdf = await task.promise;
      const shown = Math.min(pdf.numPages, MAX_PREVIEW_PAGES);
      for (let number = 1; number <= shown && !cancelled; number++) {
        const page = await pdf.getPage(number);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2, TARGET_WIDTH / base.width) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.className = "mx-auto mb-2 block h-auto w-full max-w-full bg-white";
        canvas.setAttribute("aria-label", `${title}, page ${number}`);
        await page.render({ canvas, viewport, background: "#ffffff" }).promise;
        if (!cancelled) container.appendChild(canvas);
      }
      if (!cancelled) setState({ status: "ready", shown, total: pdf.numPages });
    };

    void render().catch(() => {
      if (!cancelled) setState({ status: "error" });
    });
    return () => {
      cancelled = true;
      void destroy?.();
      container.replaceChildren();
    };
  }, [url, title]);

  return (
    <div className={className} role="region" aria-label={title}>
      {state.status === "loading" ? (
        <p role="status" className="p-4 text-sm text-muted-foreground">
          Rendering preview…
        </p>
      ) : null}
      {state.status === "error" ? (
        <p role="alert" className="p-4 text-sm text-muted-foreground">
          Preview is not available for this PDF. Download the original file to view it.
        </p>
      ) : null}
      <div ref={containerRef} />
      {state.status === "ready" && state.total > state.shown ? (
        <p className="px-2 pb-2 text-xs text-muted-foreground">
          Showing the first {state.shown} of {state.total} pages. Download the original to see all
          pages.
        </p>
      ) : null}
    </div>
  );
}
