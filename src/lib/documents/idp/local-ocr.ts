import * as pdfjs from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { createWorker, type Worker as TesseractWorker } from "tesseract.js";
import { isPdfTextPage, pdfTextItemsToOcrLines } from "./pdf-text";
import type { OcrLine, OcrPage, OcrResult, Point, Region } from "./types";

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_PDF_PAGES = 10;
const MAX_RASTER_DIMENSION = 2400;
const OCR_ASSET_ROOT = `${import.meta.env.BASE_URL}idp-runtime`;
const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png"]);

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type LocalDocumentInput = {
  bytes: Uint8Array;
  fileName: string;
  contentType: string | null;
};

function normalizedType(contentType: string | null, fileName: string): string {
  const mime = contentType?.split(";")[0]?.trim().toLowerCase();
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "pdf" && (!mime || mime === "application/octet-stream" || mime === "application/pdf"))
    return "application/pdf";
  if (ext === "png" && (!mime || mime === "application/octet-stream" || mime === "image/png"))
    return "image/png";
  if (
    (ext === "jpg" || ext === "jpeg") &&
    (!mime || mime === "application/octet-stream" || mime === "image/jpeg")
  )
    return "image/jpeg";
  throw new Error("Local capture supports matching PDF, PNG, or JPEG files only.");
}

function safeConfidence(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value / (value > 1 ? 100 : 1)))
    : undefined;
}

function rectangleRegion(
  page: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
): Region | undefined {
  if (![left, top, right, bottom].every(Number.isFinite) || right <= left || bottom <= top) return;
  const polygon: Point[] = [
    { x: left, y: top },
    { x: right, y: top },
    { x: right, y: bottom },
    { x: left, y: bottom },
  ];
  return { page, polygon };
}

function tesseractLines(
  lines: Array<{
    text: string;
    confidence: number;
    bbox: { x0: number; y0: number; x1: number; y1: number };
    words: Array<{
      text: string;
      confidence: number;
      bbox: { x0: number; y0: number; x1: number; y1: number };
    }>;
  }>,
  page: number,
): OcrLine[] {
  return lines.flatMap((line) => {
    // OCR output may include non-printing bidi/control characters from untrusted documents.
    // eslint-disable-next-line no-control-regex
    const text = line.text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ").trim();
    if (!text) return [];
    const lineRegion = rectangleRegion(
      page,
      line.bbox.x0,
      line.bbox.y0,
      line.bbox.x1,
      line.bbox.y1,
    );
    return [
      {
        text: text.slice(0, 1000),
        ...(lineRegion ? { region: lineRegion } : {}),
        words: line.words.flatMap((word) => {
          const wordText = word.text.trim().slice(0, 200);
          const confidence = safeConfidence(word.confidence);
          if (!wordText || confidence === undefined) return [];
          const region = rectangleRegion(
            page,
            word.bbox.x0,
            word.bbox.y0,
            word.bbox.x1,
            word.bbox.y1,
          );
          return [{ text: wordText, confidence, ...(region ? { region } : {}) }];
        }),
      },
    ];
  });
}

function localWorkerOptions() {
  return {
    workerPath: `${OCR_ASSET_ROOT}/tesseract/worker.min.js`,
    corePath: `${OCR_ASSET_ROOT}/tesseract/core`,
    langPath: `${OCR_ASSET_ROOT}/tessdata`,
    workerBlobURL: false,
    cachePath: "streakbooks-idp-v1",
  };
}

async function recognizeRaster(
  input: HTMLCanvasElement,
  page: number,
  worker: TesseractWorker,
): Promise<OcrPage> {
  const { data } = await worker.recognize(input, {}, { text: true, blocks: true });
  const lines = tesseractLines(
    data.blocks?.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines)) ?? [],
    page,
  );
  return { page, lines };
}

async function recognizePdf(bytes: Uint8Array): Promise<{ pages: OcrPage[]; warnings: string[] }> {
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false });
  const document = await task.promise;
  if (
    !Number.isSafeInteger(document.numPages) ||
    document.numPages < 1 ||
    document.numPages > MAX_PDF_PAGES
  ) {
    await document.destroy();
    throw new Error(`Local PDF capture supports up to ${MAX_PDF_PAGES} pages.`);
  }
  let worker: TesseractWorker | undefined;
  const warnings: string[] = [];
  const pages: OcrPage[] = [];
  try {
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const textContent = await page.getTextContent({ includeMarkedContent: false });
      const textViewport = page.getViewport({ scale: 1 });
      const textLines = pdfTextItemsToOcrLines(textContent.items, number, (rect) => {
        const converted = textViewport.convertToViewportRectangle(rect);
        return [converted[0]!, converted[1]!, converted[2]!, converted[3]!];
      });
      if (isPdfTextPage(textLines.map((line) => line.text))) {
        pages.push({
          page: number,
          width: textViewport.width,
          height: textViewport.height,
          lines: textLines.map((line) => ({
            text: line.text.slice(0, 1000),
            ...(line.region ? { region: line.region } : {}),
          })),
        });
        continue;
      }

      worker ??= await createWorker("eng", 1, {
        ...localWorkerOptions(),
        logger: () => undefined,
      });
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(
        2,
        MAX_RASTER_DIMENSION / Math.max(baseViewport.width, baseViewport.height),
      );
      const viewport = page.getViewport({ scale });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Could not prepare a private page canvas for OCR.");
      try {
        await page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" })
          .promise;
        const recognized = await recognizeRaster(canvas, number, worker);
        pages.push({ ...recognized, width: canvas.width, height: canvas.height });
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    return { pages, warnings };
  } finally {
    await worker?.terminate();
    await document.destroy();
  }
}

/** Browser-only OCR and PDF parsing. Documents never go to a hosted OCR endpoint. */
export async function recognizeDocumentLocally(input: LocalDocumentInput): Promise<OcrResult> {
  if (
    !(input.bytes instanceof Uint8Array) ||
    input.bytes.byteLength < 4 ||
    input.bytes.byteLength > MAX_FILE_BYTES
  )
    throw new Error("Local capture supports documents up to 8 MB.");
  const mimeType = normalizedType(input.contentType, input.fileName);
  const started = performance.now();
  if (mimeType === "application/pdf") {
    if (new TextDecoder("ascii").decode(input.bytes.subarray(0, 5)) !== "%PDF-")
      throw new Error("The selected file is not a valid PDF.");
    const result = await recognizePdf(input.bytes);
    return {
      engine: "streakbooks-local-pdfjs-tesseract-eng",
      pages: result.pages,
      elapsedMs: Math.round(performance.now() - started),
      warnings: result.warnings,
    };
  }
  if (!SUPPORTED_IMAGE_TYPES.has(mimeType)) throw new Error("Unsupported local capture format.");
  const worker = await createWorker("eng", 1, { ...localWorkerOptions(), logger: () => undefined });
  try {
    const arrayBuffer = input.bytes.buffer.slice(
      input.bytes.byteOffset,
      input.bytes.byteOffset + input.bytes.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([arrayBuffer], { type: mimeType });
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, MAX_RASTER_DIMENSION / Math.max(bitmap.width, bitmap.height));
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.max(1, Math.ceil(bitmap.width * scale));
      canvas.height = Math.max(1, Math.ceil(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Could not prepare a private image canvas for OCR.");
      try {
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const page = await recognizeRaster(canvas, 1, worker);
        return {
          engine: "streakbooks-local-tesseract-eng",
          pages: [{ ...page, width: canvas.width, height: canvas.height }],
          elapsedMs: Math.round(performance.now() - started),
        };
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      bitmap.close();
    }
  } finally {
    await worker.terminate();
  }
}
