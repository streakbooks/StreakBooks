import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { EventBus, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { Button } from "@/components/ui/button";

const THUMBNAIL_BATCH = 12;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;
const MAX_PRINT_PAGES = 50;
const MAX_PRINT_PAGE_PIXELS = 2_000_000;

function PageThumbnail({
  document,
  pageNumber,
  rotation,
}: {
  document: PDFDocumentProxy;
  pageNumber: number;
  rotation: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let task: RenderTask | undefined;
    setFailed(false);
    const render = async () => {
      const page = await document.getPage(pageNumber);
      if (cancelled) return;
      const angle = (page.rotate + rotation) % 360;
      const base = page.getViewport({ scale: 1, rotation: angle });
      const viewport = page.getViewport({
        scale: Math.min(96 / base.width, 128 / base.height),
        rotation: angle,
      });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      task = page.render({ canvas, viewport, background: "#ffffff" });
      await task.promise;
    };
    void render().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [document, pageNumber, rotation]);

  return (
    <span className="flex min-h-12 w-full justify-center">
      <canvas ref={canvasRef} aria-hidden="true" className={failed ? "hidden" : "max-w-full"} />
      {failed ? <span className="text-xs">Preview unavailable</span> : null}
    </span>
  );
}

/**
 * Shared read-only PDF viewer for private attachments. The host still owns
 * attachment access, downloads, and OCR review. No PDF scripting, editable
 * annotations, external links or XFA are enabled.
 */
export function PdfCanvasPreview({
  url,
  renderKey,
  title,
  className,
  onDownload,
  onRefresh,
  downloadPending = false,
}: {
  url: string;
  /** Stable attachment identity, rather than the periodically refreshed signed/blob URL. */
  renderKey: string;
  title: string;
  className?: string;
  /** Calls the host's authorized download endpoint, never the preview URL. */
  onDownload?: () => void;
  /** Reauthorize and refresh an expired private preview URL before retrying. */
  onRefresh?: () => Promise<unknown>;
  downloadPending?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerElementRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const viewerRef = useRef<PDFViewer | null>(null);
  const busRef = useRef<EventBus | null>(null);
  const urlRef = useRef(url);
  urlRef.current = url;
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [scale, setScale] = useState("page-width");
  const [zoomPercent, setZoomPercent] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState({ current: 0, total: 0 });
  const [notFound, setNotFound] = useState(false);
  const [thumbnails, setThumbnails] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [notice, setNotice] = useState("");
  const [printing, setPrinting] = useState(false);
  const printWindowRef = useRef<Window | null>(null);
  const printTaskRef = useRef<RenderTask | null>(null);
  const passwordCallback = useRef<((password: string) => void) | null>(null);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [password, setPassword] = useState("");
  const [wrongPassword, setWrongPassword] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    const viewerElement = viewerElementRef.current;
    if (!container || !viewerElement) return;
    let cancelled = false;
    const lifecycle = new AbortController();
    let destroy: (() => Promise<void>) | undefined;
    let cleanupViewer: (() => void) | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let frame = 0;
    setStatus("loading");
    passwordCallback.current = null;
    setPasswordRequired(false);
    setPassword("");
    setWrongPassword(false);
    setPdf(null);
    setPage(1);
    setPageInput("1");
    setScale("page-width");
    setZoomPercent(100);
    setRotation(0);
    setQuery("");
    setMatches({ current: 0, total: 0 });
    setNotFound(false);
    setThumbnails(false);
    setNotice("");
    setPrinting(false);
    viewerElement.replaceChildren();

    const load = async () => {
      // Load the PDF core first: the standard viewer components use the same core.
      const pdfjs = await import("pdfjs-dist");
      const [worker, components] = await Promise.all([
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
        import("pdfjs-dist/web/pdf_viewer.mjs"),
        import("pdfjs-dist/web/pdf_viewer.css"),
      ]);
      if (cancelled) return;
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const task = pdfjs.getDocument({
        url: urlRef.current,
        isEvalSupported: false,
        enableXfa: false,
      });
      destroy = () => task.destroy();
      task.onPassword = (updatePassword: (password: string) => void, reason: number) => {
        if (cancelled) return;
        passwordCallback.current = updatePassword;
        setPassword("");
        setWrongPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
        setPasswordRequired(true);
      };
      const document = await task.promise;
      if (cancelled) return;
      const eventBus = new components.EventBus();
      const linkService = new components.PDFLinkService({ eventBus });
      linkService.externalLinkEnabled = false;
      const findController = new components.PDFFindController({ eventBus, linkService });
      const viewer = new components.PDFViewer({
        container,
        viewer: viewerElement,
        eventBus,
        linkService,
        findController,
        enablePermissions: true,
        enableAutoLinking: false,
        textLayerMode: 1,
        maxCanvasPixels: 16_777_216,
        annotationMode: pdfjs.AnnotationMode.DISABLE,
        annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
        // Pass the lifecycle signal to viewer versions that support it.
        ...{ abortSignal: lifecycle.signal },
      });
      viewerRef.current = viewer;
      busRef.current = eventBus;
      const onInit = () => {
        if (cancelled) return;
        viewer.currentScaleValue = "page-width";
        frame = window.requestAnimationFrame(() => {
          if (!cancelled) viewer.update();
        });
        setPdf(document);
        setStatus("ready");
      };
      const onPage = ({ pageNumber }: { pageNumber: number }) => {
        if (cancelled) return;
        setPage(pageNumber);
        setPageInput(String(pageNumber));
      };
      const onScale = ({ scale: value }: { scale: number }) => {
        if (!cancelled) setZoomPercent(Math.round(value * 100));
      };
      const onMatches = ({
        matchesCount,
      }: {
        matchesCount: { current: number; total: number };
      }) => {
        if (!cancelled) setMatches(matchesCount);
      };
      const onFindState = ({
        state,
        matchesCount,
      }: {
        state: number;
        matchesCount: { current: number; total: number };
      }) => {
        if (cancelled) return;
        // PDF.js FindState.NOT_FOUND is 1; PENDING is 3.
        setNotFound(state === 1);
        if (matchesCount) setMatches(matchesCount);
      };
      const onPageRendered = (event: { error?: unknown }) => {
        if (!cancelled && event.error) setStatus("error");
      };
      eventBus.on("pagerendered", onPageRendered);
      eventBus.on("pagesinit", onInit);
      eventBus.on("pagechanging", onPage);
      eventBus.on("scalechanging", onScale);
      eventBus.on("updatefindmatchescount", onMatches);
      eventBus.on("updatefindcontrolstate", onFindState);
      cleanupViewer = () => {
        eventBus.off("pagerendered", onPageRendered);
        eventBus.off("pagesinit", onInit);
        eventBus.off("pagechanging", onPage);
        eventBus.off("scalechanging", onScale);
        eventBus.off("updatefindmatchescount", onMatches);
        eventBus.off("updatefindcontrolstate", onFindState);
        // Older PDF.js declarations omit null although the runtime accepts it.
        viewer.setDocument(null as unknown as PDFDocumentProxy);
        linkService.setDocument(null as unknown as PDFDocumentProxy, null);
      };
      linkService.setViewer(viewer);
      linkService.setDocument(document, null);
      viewer.setDocument(document);
      resizeObserver = new ResizeObserver(() => {
        if (!cancelled && viewer.pdfDocument) viewer.update();
      });
      resizeObserver.observe(container);
    };

    void load().catch(() => {
      if (!cancelled) setStatus("error");
    });
    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      window.cancelAnimationFrame(frame);
      passwordCallback.current = null;
      printTaskRef.current?.cancel();
      printTaskRef.current = null;
      printWindowRef.current?.close();
      printWindowRef.current = null;
      viewerRef.current = null;
      busRef.current = null;
      try {
        cleanupViewer?.();
      } finally {
        lifecycle.abort();
        void destroy?.().catch(() => undefined);
        viewerElement.replaceChildren();
      }
    };
  }, [renderKey, attempt]);

  useEffect(() => {
    const update = () => setFullscreen(window.document.fullscreenElement === rootRef.current);
    window.document.addEventListener("fullscreenchange", update);
    return () => window.document.removeEventListener("fullscreenchange", update);
  }, []);

  const submitPassword = () => {
    const submit = passwordCallback.current;
    if (!submit || !password) return;
    passwordCallback.current = null;
    setPasswordRequired(false);
    setPassword("");
    submit(password);
  };
  const ready = status === "ready" && pdf !== null;
  const total = pdf?.numPages ?? 0;
  const goTo = (number: number) => {
    if (!ready || !viewerRef.current || !Number.isFinite(number)) {
      setPageInput(String(page));
      return;
    }
    const next = Math.max(1, Math.min(total, Math.trunc(number)));
    const viewer = viewerRef.current;
    viewer.scrollPageIntoView({ pageNumber: next });
    viewer.update();
    setPageInput(String(next));
  };
  const changeScale = (value: string) => {
    const viewer = viewerRef.current;
    if (!ready || !viewer) return;
    viewer.currentScaleValue = value;
    setScale(value);
  };
  const stepZoom = (factor: number) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    changeScale(String(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, viewer.currentScale * factor))));
    setScale("custom");
  };
  const rotate = (delta: number) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const next = (viewer.pagesRotation + delta + 360) % 360;
    viewer.pagesRotation = next;
    setRotation(next);
  };
  const find = (value: string, again = false, previous = false) => {
    if (!again) {
      setQuery(value);
      setMatches({ current: 0, total: 0 });
      setNotFound(false);
    }
    busRef.current?.dispatch("find", {
      source: rootRef.current,
      type: again ? "again" : "",
      query: value,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });
  };
  const toggleFullscreen = async () => {
    setNotice("");
    try {
      if (window.document.fullscreenElement === rootRef.current) {
        await window.document.exitFullscreen();
      } else if (rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
      } else {
        setNotice("Fullscreen is unavailable in this browser.");
      }
    } catch {
      setNotice("Fullscreen is unavailable in this browser.");
    }
  };
  const printDocument = async () => {
    if (!pdf || !ready || printing) return;
    setNotice("");
    if (pdf.numPages > MAX_PRINT_PAGES) {
      setNotice(
        "For documents over 50 pages, download the original and print locally if permitted.",
      );
      return;
    }
    const target = window.open("", "_blank");
    if (!target) {
      setNotice("Allow pop-ups to print this document.");
      return;
    }
    target.opener = null;
    printWindowRef.current = target;
    setPrinting(true);
    const active = () => printWindowRef.current === target && !target.closed;
    try {
      const { PermissionFlag } = await import("pdfjs-dist");
      const permissions = await pdf.getPermissions();
      if (!active()) return;
      if (permissions !== null && !permissions.includes(PermissionFlag.PRINT)) {
        throw new Error("The PDF does not permit printing.");
      }
      const doc = target.document;
      doc.title = title;
      const style = doc.createElement("style");
      style.textContent =
        "@page { margin: 0; } body { margin: 0; } .printed-page { break-after: page; display: flex; justify-content: center; align-items: center; } .printed-page:last-child { break-after: auto; } canvas { display: block; max-width: 100%; height: auto; }";
      doc.head.appendChild(style);
      for (let number = 1; number <= pdf.numPages; number++) {
        if (!active()) return;
        const printPage = await pdf.getPage(number);
        if (!active()) return;
        const base = printPage.getViewport({ scale: 1 });
        if (!Number.isFinite(base.width * base.height) || base.width <= 0 || base.height <= 0) {
          throw new Error("The PDF contains an invalid page size.");
        }
        const scale = Math.min(
          150 / 72,
          Math.sqrt(MAX_PRINT_PAGE_PIXELS / (base.width * base.height)),
        );
        const viewport = printPage.getViewport({ scale });
        const canvas = doc.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const task = printPage.render({ canvas, viewport, background: "#ffffff" });
        printTaskRef.current = task;
        await task.promise;
        if (!active()) return;
        const wrapper = doc.createElement("div");
        wrapper.className = "printed-page";
        const pageName = "pdfPage" + number;
        style.textContent += ` @page ${pageName} { size: ${base.width}pt ${base.height}pt; margin: 0; }`;
        wrapper.style.setProperty("page", pageName);
        canvas.style.width = `${base.width}pt`;
        wrapper.appendChild(canvas);
        doc.body.appendChild(wrapper);
      }
      if (!active()) return;
      target.addEventListener("afterprint", () => target.close(), { once: true });
      target.focus();
      target.print();
    } catch (error) {
      if (active()) {
        setNotice(
          error instanceof Error
            ? error.message
            : "Printing failed. Download the original if permitted.",
        );
        target.close();
      }
    } finally {
      if (printWindowRef.current === target) {
        printTaskRef.current = null;
        setPrinting(false);
      }
    }
  };

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setNotice("");
    try {
      await onRefresh?.();
      setAttempt((value) => value + 1);
    } catch {
      setNotice("Could not refresh the private preview. Check your access and try again.");
    } finally {
      setRetrying(false);
    }
  };

  const batchStart = Math.floor((page - 1) / THUMBNAIL_BATCH) * THUMBNAIL_BATCH + 1;
  const thumbnailPages = Array.from(
    { length: Math.max(0, Math.min(THUMBNAIL_BATCH, total - batchStart + 1)) },
    (_, index) => batchStart + index,
  );

  return (
    <div
      ref={rootRef}
      className={`relative min-h-0 min-w-0 ${className ?? ""}`}
      role="region"
      data-pdf-viewer={ready ? "ready" : "unavailable"}
      aria-label={title}
      onKeyDown={(event) => {
        if (ready && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
          event.preventDefault();
          event.stopPropagation();
          searchRef.current?.focus();
        }
      }}
    >
      <div className="flex h-full min-h-0 min-w-0 flex-col bg-background text-foreground">
        <div
          className="flex flex-wrap items-center gap-1 border-b p-1"
          role="group"
          aria-label="PDF controls"
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready}
            aria-pressed={thumbnails}
            data-pdf-action="thumbnails"
            onClick={() => setThumbnails(!thumbnails)}
          >
            Pages
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || page <= 1}
            aria-label="Previous page"
            data-pdf-action="previous"
            onClick={() => goTo(page - 1)}
          >
            ‹
          </Button>
          <div className="flex items-center gap-1">
            <input
              aria-label="Page number"
              inputMode="numeric"
              className="h-8 w-12 rounded border bg-background px-1 text-center text-xs"
              disabled={!ready}
              value={pageInput}
              onChange={(event) => setPageInput(event.target.value)}
              onBlur={() => setPageInput(String(page))}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  goTo(Number(pageInput));
                }
              }}
            />
            <span className="text-xs">/ {total || "–"}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || page >= total}
            aria-label="Next page"
            data-pdf-action="next"
            onClick={() => goTo(page + 1)}
          >
            ›
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || zoomPercent <= ZOOM_MIN * 100}
            aria-label="Zoom out"
            data-pdf-action="zoom-out"
            onClick={() => stepZoom(1 / 1.2)}
          >
            −
          </Button>
          <select
            className="h-8 rounded border bg-background px-1 text-xs"
            aria-label="PDF zoom"
            disabled={!ready}
            value={scale}
            onChange={(event) => changeScale(event.target.value)}
          >
            <option value="auto">Automatic zoom</option>
            <option value="page-width">Fit width</option>
            <option value="page-fit">Fit page</option>
            <option value="1">100%</option>
            <option value="custom" disabled>
              {zoomPercent}%
            </option>
          </select>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || zoomPercent >= ZOOM_MAX * 100}
            aria-label="Zoom in"
            data-pdf-action="zoom-in"
            onClick={() => stepZoom(1.2)}
          >
            +
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready}
            aria-label="Rotate counterclockwise"
            onClick={() => rotate(-90)}
          >
            ↶
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready}
            aria-label="Rotate clockwise"
            data-pdf-action="rotate"
            onClick={() => rotate(90)}
          >
            ↷
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready}
            data-pdf-action="fullscreen"
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen ? "Exit fullscreen" : "Fullscreen"}
          </Button>
          {onDownload ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={downloadPending}
              data-pdf-action="download"
              onClick={onDownload}
            >
              Download
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || printing}
            data-pdf-action="print"
            onClick={() => void printDocument()}
          >
            {printing ? "Preparing print…" : "Print"}
          </Button>
        </div>
        <div
          className="flex flex-wrap items-center gap-1 border-b p-1"
          role="search"
          aria-label="Find text in PDF"
        >
          <input
            ref={searchRef}
            data-pdf-action="find"
            aria-label="Find text in PDF"
            placeholder="Find in PDF…"
            className="h-8 min-w-24 flex-1 rounded border bg-background px-2 text-xs"
            disabled={!ready}
            value={query}
            onChange={(event) => find(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                find(query, true, event.shiftKey);
              }
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || !query}
            aria-label="Previous match"
            onClick={() => find(query, true, true)}
          >
            ↑
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!ready || !query}
            aria-label="Next match"
            onClick={() => find(query, true)}
          >
            ↓
          </Button>
          <span role="status" className="text-xs">
            {query
              ? notFound
                ? "No matches"
                : matches.total
                  ? `${matches.current} / ${matches.total}`
                  : "Searching…"
              : ""}
          </span>
        </div>
        {notice ? (
          <p role="status" className="px-2 text-xs">
            {notice}
          </p>
        ) : null}
        {passwordRequired ? (
          <div className="space-y-2 border-b p-3">
            <p role="status" className="text-sm">
              {wrongPassword
                ? "Incorrect PDF password. Try again."
                : "This PDF is password protected."}
            </p>
            <input
              type="password"
              autoComplete="off"
              aria-label="PDF password"
              className="h-8 rounded border bg-background px-2 text-sm"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  submitPassword();
                }
              }}
            />
            <Button type="button" size="sm" disabled={!password} onClick={submitPassword}>
              Unlock
            </Button>
          </div>
        ) : status === "loading" ? (
          <p role="status" className="p-2 text-sm">
            Rendering preview…
          </p>
        ) : null}
        {status === "error" ? (
          <div role="alert" className="p-2 text-sm">
            Preview is not available. Retry or use the host's download action.
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={retrying}
              onClick={() => void retry()}
            >
              {retrying ? "Refreshing…" : "Retry"}
            </Button>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1">
          {ready && thumbnails && pdf ? (
            <aside
              className="w-28 shrink-0 overflow-auto border-r p-1"
              aria-label="Page thumbnails"
            >
              <div className="flex justify-between">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Previous thumbnail group"
                  disabled={batchStart === 1}
                  onClick={() => goTo(batchStart - 1)}
                >
                  ‹
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Next thumbnail group"
                  disabled={batchStart + THUMBNAIL_BATCH > total}
                  onClick={() => goTo(batchStart + THUMBNAIL_BATCH)}
                >
                  ›
                </Button>
              </div>
              {thumbnailPages.map((number) => (
                <button
                  key={number}
                  type="button"
                  aria-label={`Go to page ${number}`}
                  aria-current={page === number ? "page" : undefined}
                  className={`mb-1 flex w-full flex-col items-center gap-1 rounded border p-1 text-xs ${page === number ? "border-primary" : ""}`}
                  onClick={() => goTo(number)}
                >
                  <PageThumbnail document={pdf} pageNumber={number} rotation={rotation} />
                  {number}
                </button>
              ))}
            </aside>
          ) : null}
          <div className="relative min-w-0 flex-1 bg-muted">
            <div
              ref={containerRef}
              className="absolute inset-0 overflow-auto"
              tabIndex={0}
              aria-label="PDF pages"
            >
              <div ref={viewerElementRef} className="pdfViewer" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
