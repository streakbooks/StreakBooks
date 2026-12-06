import { chromium } from "playwright";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";

const server = await createServer({
  configFile: "./vite.config.ts",
  plugins: [
    {
      name: "idp-test-public-wasm-module",
      configureServer(testServer) {
        testServer.middlewares.use(async (request, response, next) => {
          const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
          if (pathname !== "/idp-runtime/onnxruntime/ort-wasm-simd-threaded.mjs") return next();
          try {
            const moduleBytes = await readFile(
              resolve("public/idp-runtime/onnxruntime/ort-wasm-simd-threaded.mjs"),
            );
            response.statusCode = 200;
            response.setHeader("Content-Type", "text/javascript; charset=utf-8");
            response.end(moduleBytes);
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 0,
    strictPort: false,
  },
});
let browser;

try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Vite did not expose a local test URL.");
  const url = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.IDP_TEST_CHROMIUM_PATH
      ? { executablePath: process.env.IDP_TEST_CHROMIUM_PATH }
      : {}),
  });
  const page = await browser.newPage();
  const workerErrors = [];
  const remoteRequests = [];
  const assetResponses = [];
  page.on("request", (request) => {
    if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/))
      remoteRequests.push(request.url());
  });
  page.on("console", (message) => {
    const text = message.text();
    if (
      message.type() === "error" &&
      !text.includes("[W:onnxruntime:, graph.cc:5241 CleanUnusedInitializersAndNodeArgs]")
    )
      workerErrors.push(text);
  });
  page.on("requestfailed", (request) =>
    assetResponses.push(`failed ${request.url()}: ${request.failure()?.errorText ?? "unknown"}`),
  );
  page.on("response", (response) => {
    if (response.url().includes("idp-runtime/"))
      assetResponses.push(
        `${response.status()} ${response.url()} (${response.request().resourceType()})`,
      );
  });
  page.on("worker", (worker) => {
    assetResponses.push(`worker ${worker.url()}`);
    worker.on("console", (message) => {
      const text = message.text();
      if (
        message.type() === "error" &&
        !text.includes("[W:onnxruntime:, graph.cc:5241 CleanUnusedInitializersAndNodeArgs]")
      )
        workerErrors.push(`worker: ${text}`);
    });
    worker.on("error", (error) => workerErrors.push(`worker: ${error.message}`));
  });
  await page.goto(`${url}/idp-runtime/THIRD-PARTY-NOTICES.md`, { waitUntil: "domcontentloaded" });
  const crossOriginIsolated = await page.evaluate(() => window.crossOriginIsolated);
  const { result, imageBase64 } = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1400;
    canvas.height = 600;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable in the browser.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111";
    context.font = "bold 48px Arial";
    context.fillText("TAX INVOICE", 70, 100);
    context.font = "34px Arial";
    context.fillText("Supplier: Harbor Supply Ltd", 70, 190);
    context.fillText("Invoice No: HS-2026-91", 70, 250);
    context.fillText("Invoice Date: 12/04/2026", 70, 310);
    context.fillText("Currency: USD", 70, 370);
    context.fillText("Total due: USD 26.40", 70, 430);
    const image = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not make OCR test image."))),
        "image/png",
      ),
    );
    const bytes = new Uint8Array(await image.arrayBuffer());
    const imageBase64 = btoa(String.fromCharCode(...bytes));
    const { recognizeDocumentLocally } = await import("/src/lib/documents/idp/local-ocr.ts");
    const result = await recognizeDocumentLocally({
      bytes,
      fileName: "synthetic-invoice.png",
      contentType: "image/png",
    });
    return { result, imageBase64 };
  });
  const extractedText = result
    .flatMap((engineResult) => engineResult.pages)
    .flatMap((pageResult) => pageResult.lines.map((line) => line.text))
    .join("\n");
  if (!/TAX INVOICE/i.test(extractedText) || !/Harbor Supply/i.test(extractedText)) {
    throw new Error(
      `Local Tesseract output did not contain the expected invoice text: ${extractedText}`,
    );
  }
  const imageEngines = result.map((engineResult) => engineResult.engine);
  if (
    !imageEngines.includes("streakbooks-local-tesseract-eng") ||
    !imageEngines.includes("streakbooks-local-paddleocr-ppocrv5")
  )
    throw new Error(
      `Expected both local OCR engines, received: ${imageEngines.join(", ")}; warnings: ${JSON.stringify(result.flatMap((item) => item.warnings ?? []))}; asset requests: ${JSON.stringify(assetResponses)}; worker errors: ${JSON.stringify(workerErrors)}`,
    );
  const consensus = await page.evaluate(async (engineResults) => {
    const { consensusOcr } = await import("/src/lib/documents/idp/engine.ts");
    return consensusOcr(engineResults);
  }, result);
  const consensusLines = consensus.pages.flatMap((ocrPage) => ocrPage.lines);
  if (consensusLines.length !== new Set(consensusLines.map((line) => line.text)).size)
    throw new Error("OCR consensus retained duplicate exact text lines.");
  if (
    !consensusLines.some((line) => line.engineIds?.includes("streakbooks-local-paddleocr-ppocrv5"))
  )
    throw new Error("OCR consensus lost PaddleOCR line provenance.");
  const engineCount = new Set(result.map((engineResult) => engineResult.engine)).size;
  if (
    consensusLines.some(
      (line) =>
        line.engineAgreement?.engineCount !== engineCount ||
        line.engineAgreement.agreeingEngineCount !== line.engineIds?.length ||
        line.engineAgreement.agreeingEngineCount < 1,
    )
  )
    throw new Error("OCR consensus returned invalid distinct-engine agreement provenance.");
  if (workerErrors.length)
    throw new Error(`Browser worker reported errors: ${workerErrors.join("; ")}`);

  const portugueseResult = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1500;
    canvas.height = 500;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable for the Portuguese OCR fixture.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111";
    context.font = "bold 48px Arial";
    context.fillText("FATURA - RECIBO", 70, 100);
    context.font = "36px Arial";
    context.fillText("Fornecedor: Lojas Benfica Lda", 70, 190);
    context.fillText("N.º fatura: PT-2026-184", 70, 270);
    context.fillText("Total: 123,45 EUR", 70, 350);
    const image = await new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("Could not make language fixture."))),
        "image/png",
      ),
    );
    const bytes = new Uint8Array(await image.arrayBuffer());
    const { recognizeDocumentLocally } = await import("/src/lib/documents/idp/local-ocr.ts");
    return recognizeDocumentLocally({
      bytes,
      fileName: "portuguese-invoice.png",
      contentType: "image/png",
      languageHints: ["por"],
    });
  });
  const portugueseText = portugueseResult
    .flatMap((engineResult) => engineResult.pages)
    .flatMap((pageResult) => pageResult.lines.map((line) => line.text))
    .join("\n");
  if (
    !portugueseResult.some(
      (engineResult) => engineResult.engine === "streakbooks-local-tesseract-eng-por",
    ) ||
    !/FATURA/i.test(portugueseText) ||
    !/Benfica/i.test(portugueseText)
  ) {
    throw new Error(`Local Portuguese OCR missed language-fixture text: ${portugueseText}`);
  }
  if (workerErrors.length)
    throw new Error(`Browser worker reported errors: ${workerErrors.join("; ")}`);

  const digitalPdf = await PDFDocument.create();
  const digitalPage = digitalPdf.addPage();
  const font = await digitalPdf.embedFont(StandardFonts.Helvetica);
  for (const [index, line] of [
    "TAX INVOICE",
    "Supplier: Harbor Supply Ltd",
    "Invoice No: HS-2026-91",
    "Total due: USD 26.40",
  ].entries()) {
    digitalPage.drawText(line, {
      x: 60,
      y: 720 - index * 32,
      size: 20,
      font,
      color: rgb(0, 0, 0),
    });
  }
  const digitalBytes = await digitalPdf.save();
  const digitalResult = await page.evaluate(async (bytes) => {
    const { recognizeDocumentLocally } = await import("/src/lib/documents/idp/local-ocr.ts");
    return recognizeDocumentLocally({
      bytes: new Uint8Array(bytes),
      fileName: "digital-invoice.pdf",
      contentType: "application/pdf",
    });
  }, Array.from(digitalBytes));
  const digitalText = digitalResult
    .flatMap((engineResult) => engineResult.pages)
    .flatMap((pageResult) => pageResult.lines.map((line) => line.text))
    .join("\n");
  if (!/Harbor Supply/i.test(digitalText) || !/26\.40/.test(digitalText)) {
    throw new Error(`Local PDF text extraction missed invoice text: ${digitalText}`);
  }

  const scannedPdf = await PDFDocument.create();
  const scannedPage = scannedPdf.addPage();
  const embeddedImage = await scannedPdf.embedPng(Buffer.from(imageBase64, "base64"));
  scannedPage.drawImage(embeddedImage, { x: 50, y: 260, width: 512, height: 220 });
  const scannedBytes = await scannedPdf.save();
  const scannedResult = await page.evaluate(async (bytes) => {
    const { recognizeDocumentLocally } = await import("/src/lib/documents/idp/local-ocr.ts");
    return recognizeDocumentLocally({
      bytes: new Uint8Array(bytes),
      fileName: "scanned-invoice.pdf",
      contentType: "application/pdf",
    });
  }, Array.from(scannedBytes));
  const scannedText = scannedResult
    .flatMap((engineResult) => engineResult.pages)
    .flatMap((pageResult) => pageResult.lines.map((line) => line.text))
    .join("\n");
  if (!/TAX INVOICE/i.test(scannedText) || !/Harbor Supply/i.test(scannedText)) {
    throw new Error(`Local scanned-PDF OCR missed invoice text: ${scannedText}`);
  }
  if (
    !scannedResult.some(
      (engineResult) => engineResult.engine === "streakbooks-local-paddleocr-ppocrv5",
    )
  )
    throw new Error("Scanned PDF did not run the local PaddleOCR engine.");
  if (remoteRequests.length)
    throw new Error(`Local OCR made unexpected remote requests: ${remoteRequests.join(", ")}`);

  console.log(
    JSON.stringify({
      status: "passed",
      image: {
        engines: result.map(({ engine, elapsedMs }) => ({ engine, elapsedMs })),
        text: extractedText,
      },
      portugueseImage: {
        engines: portugueseResult.map(({ engine, elapsedMs }) => ({ engine, elapsedMs })),
        text: portugueseText,
      },
      digitalPdf: {
        engines: digitalResult.map(({ engine, elapsedMs }) => ({ engine, elapsedMs })),
        text: digitalText,
      },
      scannedPdf: {
        engines: scannedResult.map(({ engine, elapsedMs }) => ({ engine, elapsedMs })),
        text: scannedText,
      },
      remoteRequests: remoteRequests.length,
      crossOriginIsolated,
    }),
  );
} finally {
  await browser?.close();
  await server.close();
}
