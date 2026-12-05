import * as pdfjs from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { createWorker, type Worker as TesseractWorker } from "tesseract.js";
import { isPdfTextPage, pdfTextItemsToOcrLines } from "./pdf-text";
import { assertBoundedRasterDimensions, readBoundedRasterDimensions } from "./image-header";
import type { OcrLine, OcrPage, OcrResult, Point, Region } from "./types";
import { localTesseractEngineId, resolveTesseractLanguages } from "./ocr-languages";

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_PDF_PAGES = 10;
const MAX_RASTER_DIMENSION = 2400;
const OCR_ASSET_ROOT = `${import.meta.env.BASE_URL}idp-runtime`;
const PADDLE_ASSET_ROOT = `${OCR_ASSET_ROOT}/paddle`;
const ONNX_ASSET_ROOT = `${OCR_ASSET_ROOT}/onnxruntime/`;
const SUPPORTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png"]);

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type LocalDocumentInput = {
  bytes: Uint8Array;
  fileName: string;
  contentType: string | null;
  languageHints?: string[];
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

function localEngineError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown initialization error";
  // eslint-disable-next-line no-control-regex
  return `${error.name}: ${(error.stack ?? error.message).replace(/[\r\n\u0000-\u001f]/gu, " ").slice(0, 500)}`;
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

// Reuse locally hosted OCR models during a short capture session. Calls are
// serialized so the worker-backed runtimes never receive overlapping jobs.
let sharedTesseract: { languages: string; worker: TesseractWorker } | undefined;
let sharedPaddle: PaddleRunner | undefined;
let paddleInitialization: Promise<PaddleRunner> | undefined;
let localOcrQueue: Promise<void> = Promise.resolve();
let modelIdleTimer: ReturnType<typeof setTimeout> | undefined;

async function getTesseractWorker(languages: string): Promise<TesseractWorker> {
  if (sharedTesseract?.languages === languages) return sharedTesseract.worker;
  await sharedTesseract?.worker.terminate();
  sharedTesseract = undefined;
  const worker = await createWorker(languages, 1, {
    ...localWorkerOptions(),
    logger: () => undefined,
  });
  sharedTesseract = { languages, worker };
  return worker;
}

async function getPaddleRunner(): Promise<PaddleRunner> {
  if (sharedPaddle) return sharedPaddle;
  paddleInitialization ??= createPaddleRunner();
  try {
    sharedPaddle = await paddleInitialization;
    return sharedPaddle;
  } finally {
    paddleInitialization = undefined;
  }
}

async function releaseCachedModels(): Promise<void> {
  const tesseract = sharedTesseract?.worker;
  const paddle = sharedPaddle;
  sharedTesseract = undefined;
  sharedPaddle = undefined;
  paddleInitialization = undefined;
  await Promise.allSettled([tesseract?.terminate(), paddle?.dispose()]);
}

function scheduleModelRelease(): void {
  if (!sharedTesseract && !sharedPaddle) return;
  if (modelIdleTimer) clearTimeout(modelIdleTimer);
  modelIdleTimer = setTimeout(() => {
    modelIdleTimer = undefined;
    void releaseCachedModels();
  }, 90_000);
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

type PaddleRunner = Awaited<
  ReturnType<(typeof import("@paddleocr/paddleocr-js"))["PaddleOCR"]["create"]>
>;

async function createPaddleRunner(): Promise<PaddleRunner> {
  const { PaddleOCR } = await import("@paddleocr/paddleocr-js");
  // ONNX Runtime accepts a per-file override at runtime. Keeping the wasm module
  // embedded in the SDK avoids a Vite-transformed dynamic import and CDN fallback.
  const wasmPaths = {
    mjs: `${ONNX_ASSET_ROOT}ort-wasm-simd-threaded.mjs`,
    wasm: `${ONNX_ASSET_ROOT}ort-wasm-simd-threaded.wasm`,
  };
  return PaddleOCR.create({
    textDetectionModelName: "PP-OCRv5_mobile_det",
    textRecognitionModelName: "PP-OCRv5_mobile_rec",
    textDetectionModelAsset: { url: `${PADDLE_ASSET_ROOT}/PP-OCRv5_mobile_det.tar` },
    textRecognitionModelAsset: { url: `${PADDLE_ASSET_ROOT}/PP-OCRv5_mobile_rec.tar` },
    worker: true,
    ortOptions: {
      backend: "wasm",
      wasmPaths: wasmPaths as unknown as string,
      numThreads: 1,
      simd: true,
    },
  });
}

async function recognizeWithPaddle(
  input: HTMLCanvasElement,
  page: number,
  runner: PaddleRunner,
): Promise<OcrPage> {
  const [result] = await runner.predict(input);
  const lines: OcrLine[] = (result?.items ?? []).flatMap((item) => {
    // eslint-disable-next-line no-control-regex
    const text = item.text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ").trim();
    if (!text) return [];
    const xs = item.poly.map((point) => point[0]);
    const ys = item.poly.map((point) => point[1]);
    const region = rectangleRegion(
      page,
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs),
      Math.max(...ys),
    );
    const confidence = safeConfidence(item.score);
    return [
      {
        text: text.slice(0, 1000),
        ...(region ? { region } : {}),
        ...(confidence === undefined
          ? {}
          : { words: [{ text: text.slice(0, 200), confidence, ...(region ? { region } : {}) }] }),
      },
    ];
  });
  return {
    page,
    width: result?.image.width ?? input.width,
    height: result?.image.height ?? input.height,
    lines,
  };
}

async function recognizePdf(
  bytes: Uint8Array,
  languages: string,
): Promise<{ results: OcrResult[]; warnings: string[] }> {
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
  const pdfPages: OcrPage[] = [];
  const tesseractPages: OcrPage[] = [];
  const paddlePages: OcrPage[] = [];
  let paddle: PaddleRunner | undefined;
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
        pdfPages.push({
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

      worker ??= await getTesseractWorker(languages);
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
        tesseractPages.push({ ...recognized, width: canvas.width, height: canvas.height });
        if (!paddle) {
          try {
            paddle = await getPaddleRunner();
          } catch (error) {
            warnings.push(
              `The local PaddleOCR model could not initialize (${localEngineError(error)}); local Tesseract OCR was used.`,
            );
          }
        }
        if (paddle) {
          try {
            const secondary = await recognizeWithPaddle(canvas, number, paddle);
            paddlePages.push({ ...secondary, width: canvas.width, height: canvas.height });
          } catch (error) {
            warnings.push(
              `The second local OCR engine could not process PDF page ${number} (${localEngineError(error)}).`,
            );
          }
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    const results: OcrResult[] = [];
    if (pdfPages.length) results.push({ engine: "streakbooks-local-pdfjs-text", pages: pdfPages });
    if (tesseractPages.length)
      results.push({ engine: localTesseractEngineId(languages), pages: tesseractPages });
    if (paddlePages.length)
      results.push({ engine: "streakbooks-local-paddleocr-ppocrv5", pages: paddlePages });
    return { results, warnings };
  } finally {
    await document.destroy();
  }
}

/** Browser-only OCR and PDF parsing. Documents never go to a hosted OCR endpoint. */
async function recognizeDocumentLocallyQueued(input: LocalDocumentInput): Promise<OcrResult[]> {
  if (
    !(input.bytes instanceof Uint8Array) ||
    input.bytes.byteLength < 4 ||
    input.bytes.byteLength > MAX_FILE_BYTES
  )
    throw new Error("Local capture supports documents up to 8 MB.");
  const mimeType = normalizedType(input.contentType, input.fileName);
  const languages = resolveTesseractLanguages(input.languageHints);
  const started = performance.now();
  if (mimeType === "application/pdf") {
    if (new TextDecoder("ascii").decode(input.bytes.subarray(0, 5)) !== "%PDF-")
      throw new Error("The selected file is not a valid PDF.");
    const result = await recognizePdf(input.bytes, languages);
    if (!result.results.length) throw new Error("No readable text was found in the PDF.");
    return result.results.map((ocr) => ({
      ...ocr,
      elapsedMs: Math.round(performance.now() - started),
      ...(result.warnings.length ? { warnings: result.warnings } : {}),
    }));
  }
  if (!SUPPORTED_IMAGE_TYPES.has(mimeType)) throw new Error("Unsupported local capture format.");
  readBoundedRasterDimensions(input.bytes, mimeType);
  const worker = await getTesseractWorker(languages);
  let paddle: PaddleRunner | undefined;
  const warnings: string[] = [];
  const arrayBuffer = input.bytes.buffer.slice(
    input.bytes.byteOffset,
    input.bytes.byteOffset + input.bytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], { type: mimeType });
  const bitmap = await createImageBitmap(blob);
  try {
    assertBoundedRasterDimensions(bitmap.width, bitmap.height);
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
      const results: OcrResult[] = [];
      const primary = await recognizeRaster(canvas, 1, worker);
      results.push({
        engine: localTesseractEngineId(languages),
        pages: [{ ...primary, width: canvas.width, height: canvas.height }],
      });
      try {
        paddle = await getPaddleRunner();
        const secondary = await recognizeWithPaddle(canvas, 1, paddle);
        results.push({
          engine: "streakbooks-local-paddleocr-ppocrv5",
          pages: [{ ...secondary, width: canvas.width, height: canvas.height }],
        });
      } catch (error) {
        warnings.push(
          `The second local OCR engine was unavailable (${localEngineError(error)}); local Tesseract OCR was used.`,
        );
      }
      const elapsedMs = Math.round(performance.now() - started);
      return results.map((ocr) => ({
        ...ocr,
        elapsedMs,
        ...(warnings.length ? { warnings } : {}),
      }));
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    bitmap.close();
  }
}

export function recognizeDocumentLocally(input: LocalDocumentInput): Promise<OcrResult[]> {
  const task = localOcrQueue.then(async () => {
    if (modelIdleTimer) clearTimeout(modelIdleTimer);
    modelIdleTimer = undefined;
    return recognizeDocumentLocallyQueued(input);
  });
  localOcrQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task.finally(scheduleModelRelease);
}
