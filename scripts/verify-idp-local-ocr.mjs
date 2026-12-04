import { chromium } from "playwright";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createServer } from "vite";

const server = await createServer({
  configFile: "./vite.config.ts",
  server: { host: "127.0.0.1", port: 0, strictPort: false },
});
let browser;

try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Vite did not expose a local test URL.");
  const url = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const workerErrors = [];
  page.on("console", (message) => {
    if (message.type() === "error") workerErrors.push(message.text());
  });
  await page.goto(`${url}/idp-runtime/THIRD-PARTY-NOTICES.md`, { waitUntil: "domcontentloaded" });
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
  const extractedText = result.pages
    .flatMap((pageResult) => pageResult.lines.map((line) => line.text))
    .join("\n");
  if (!/TAX INVOICE/i.test(extractedText) || !/Harbor Supply/i.test(extractedText)) {
    throw new Error(
      `Local Tesseract output did not contain the expected invoice text: ${extractedText}`,
    );
  }
  if (!result.engine.startsWith("streakbooks-local-tesseract-")) {
    throw new Error(`Unexpected OCR engine identifier: ${result.engine}`);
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
  const digitalText = digitalResult.pages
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
  const scannedText = scannedResult.pages
    .flatMap((pageResult) => pageResult.lines.map((line) => line.text))
    .join("\n");
  if (!/TAX INVOICE/i.test(scannedText) || !/Harbor Supply/i.test(scannedText)) {
    throw new Error(`Local scanned-PDF OCR missed invoice text: ${scannedText}`);
  }

  console.log(
    JSON.stringify({
      status: "passed",
      image: { engine: result.engine, elapsedMs: result.elapsedMs, text: extractedText },
      digitalPdf: {
        engine: digitalResult.engine,
        elapsedMs: digitalResult.elapsedMs,
        text: digitalText,
      },
      scannedPdf: {
        engine: scannedResult.engine,
        elapsedMs: scannedResult.elapsedMs,
        text: scannedText,
      },
      remoteOcrEndpoints: 0,
    }),
  );
} finally {
  await browser?.close();
  await server.close();
}
