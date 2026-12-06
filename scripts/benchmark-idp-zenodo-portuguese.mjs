import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";
import { createServer } from "vite";

const corpusRoot = resolve("work/idp-zenodo-benchmark");
const annotationsPath = resolve(corpusRoot, "annotations.zip");
const imagesPath = resolve(corpusRoot, "images.zip");
const sampleLimit = Math.max(1, Math.min(100, Number(process.env.IDP_BENCHMARK_SAMPLE_SIZE ?? 50)));
const expectedMd5 = {
  annotations: "941deec66609f158cfd7ce5add75a17b",
  images: "5109286806b96db32da7d6206051ee61",
};

async function md5(path) {
  const hash = createHash("md5");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function norm(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLocaleLowerCase("pt-PT")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function normalizeDate(value) {
  const text = String(value ?? "").trim();
  const match = /(?:^|\D)(\d{1,4})[./-](\d{1,2})[./-](\d{2,4})(?:\D|$)/u.exec(text);
  if (!match) return undefined;
  let day, month, year;
  if (match[1].length === 4) [, year, month, day] = match;
  else {
    [, day, month, year] = match;
    if (year.length === 2) year = `20${year}`;
  }
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  )
    return undefined;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function normalizeEuroMinor(value) {
  let text = String(value ?? "").trim();
  if (!text) return undefined;
  const negative = /^\s*\(.*\)\s*$/u.test(text) || /^\s*-/.test(text);
  text = text
    .replace(/[()\s€EUR]/giu, "")
    .replace(/[^\d.,'-]/gu, "")
    .replace(/['’]/gu, "");
  if (text.includes(",")) text = text.replace(/\./gu, "").replace(",", ".");
  else if ((text.match(/\./gu) ?? []).length > 1) text = text.replace(/\./gu, "");
  const amount = Number(text);
  return Number.isFinite(amount)
    ? Math.round(Math.abs(amount) * 100) * (negative ? -1 : 1)
    : undefined;
}

function expectedFromAnnotation(annotation) {
  const expected = {};
  const date = normalizeDate(annotation.date);
  const totalMinor = normalizeEuroMinor(annotation.total);
  const taxMinor = normalizeEuroMinor(annotation.iva_amount);
  if (typeof annotation.company === "string" && annotation.company.trim())
    expected.supplier = norm(annotation.company);
  if (typeof annotation.invoice_number === "string" && annotation.invoice_number.trim())
    expected.reference = norm(annotation.invoice_number);
  if (date) expected.issueDate = date;
  if (totalMinor !== undefined) expected.totalMinor = totalMinor;
  if (taxMinor !== undefined) expected.taxTotalMinor = taxMinor;
  return expected;
}

function wilson(successes, count) {
  if (!count) return null;
  const z = 1.96;
  const p = successes / count;
  const denom = 1 + (z * z) / count;
  const center = (p + (z * z) / (2 * count)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / count + (z * z) / (4 * count * count))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] : 0;
  return { p50: at(0.5), p95: at(0.95), max: at(1) };
}

if (
  (await md5(annotationsPath)) !== expectedMd5.annotations ||
  (await md5(imagesPath)) !== expectedMd5.images
)
  throw new Error(
    "The local benchmark archive checksum does not match the Zenodo CC BY 4.0 record.",
  );

const [annotationBuffer, imageBuffer] = await Promise.all([
  readFile(annotationsPath),
  readFile(imagesPath),
]);
const [annotationZip, imageZip] = await Promise.all([
  JSZip.loadAsync(annotationBuffer),
  JSZip.loadAsync(imageBuffer),
]);
const imageEntries = new Map(
  Object.values(imageZip.files)
    .filter((entry) => !entry.dir && /\.jpe?g$/iu.test(entry.name))
    .map((entry) => [
      entry.name
        .split("/")
        .at(-1)
        .replace(/\.[^.]+$/u, ""),
      entry,
    ]),
);
const cases = [];
for (const entry of Object.values(annotationZip.files)) {
  if (entry.dir || !entry.name.toLocaleLowerCase("en").endsWith(".txt")) continue;
  const id = entry.name
    .split("/")
    .at(-1)
    .replace(/\.txt$/iu, "");
  const image = imageEntries.get(id);
  if (!image) continue;
  try {
    const annotation = JSON.parse(await entry.async("text"));
    const expected = expectedFromAnnotation(annotation);
    if (Object.keys(expected).length) cases.push({ entry: image, expected });
  } catch {
    // Malformed labels are excluded rather than counted as successful predictions.
  }
}
cases.sort((a, b) => a.entry.name.localeCompare(b.entry.name));
if (cases.length < sampleLimit)
  throw new Error(`Only ${cases.length} labelled documents were found.`);
const sample =
  sampleLimit === 1
    ? [cases[0]]
    : Array.from(
        { length: sampleLimit },
        (_, index) => cases[Math.round((index * (cases.length - 1)) / (sampleLimit - 1))],
      );

const server = await createServer({
  configFile: "./vite.config.ts",
  plugins: [
    {
      name: "idp-benchmark-public-wasm-module",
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
  server: { host: "127.0.0.1", port: 0 },
});
let browser;
try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Vite did not expose a local test URL.");
  browser = await chromium.launch({
    headless: true,
    ...(process.env.IDP_TEST_CHROMIUM_PATH
      ? { executablePath: process.env.IDP_TEST_CHROMIUM_PATH }
      : {}),
  });
  const page = await browser.newPage();
  const remoteRequests = [];
  page.on("request", (request) => {
    if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/))
      remoteRequests.push(request.url());
  });
  await page.goto(`http://127.0.0.1:${address.port}/idp-runtime/THIRD-PARTY-NOTICES.md`, {
    waitUntil: "domcontentloaded",
  });
  const observations = [];
  for (let index = 0; index < sample.length; index++) {
    const item = sample[index];
    const bytes = await item.entry.async("uint8array");
    const encodedBytes = Buffer.from(bytes).toString("base64");
    const result = await page.evaluate(
      async ({ encodedBytes, expected }) => {
        const { recognizeDocumentLocally } = await import("/src/lib/documents/idp/local-ocr.ts");
        const { consensusOcr, extractAccountingDocument } =
          await import("/src/lib/documents/idp/engine.ts");
        const started = performance.now();
        const binary = atob(encodedBytes);
        const documentBytes = new Uint8Array(binary.length);
        for (let byte = 0; byte < binary.length; byte++)
          documentBytes[byte] = binary.charCodeAt(byte);
        const ocr = await recognizeDocumentLocally({
          bytes: documentBytes,
          fileName: "rights-cleared-portuguese-document.jpg",
          contentType: "image/jpeg",
          languageHints: ["por"],
        });
        const ocrMs = Math.max(...ocr.map((item) => item.elapsedMs ?? 0));
        const extractStarted = performance.now();
        const consensus = consensusOcr(ocr);
        const extraction = extractAccountingDocument([consensus], [], {
          languageHints: ["por"],
        });
        const extractionMs = performance.now() - extractStarted;
        const normalized = (value) =>
          String(value ?? "")
            .normalize("NFKD")
            .replace(/[\u0300-\u036f]/gu, "")
            .toLocaleLowerCase("pt-PT")
            .replace(/[^\p{L}\p{N}]+/gu, "");
        const euroMinor = (value) => {
          let text = String(value ?? "")
            .replace(/[()\s€EUR]/giu, "")
            .replace(/[’']/gu, "");
          const negative = text.startsWith("-") || (value.includes("(") && value.includes(")"));
          text = text.replace(/-/gu, "");
          const comma = text.lastIndexOf(",");
          const dot = text.lastIndexOf(".");
          if (comma >= 0 && dot >= 0)
            text =
              comma > dot ? text.replace(/\./gu, "").replace(",", ".") : text.replace(/,/gu, "");
          else if (comma >= 0) text = text.replace(/\./gu, "").replace(",", ".");
          else if ((text.match(/\./gu) ?? []).length > 1) text = text.replace(/\./gu, "");
          const amount = Number(text);
          return Number.isFinite(amount)
            ? Math.round(Math.abs(amount) * 100) * (negative ? -1 : 1)
            : undefined;
        };
        const ocrLines = ocr.flatMap((result) =>
          result.pages.flatMap((page) => page.lines.map((line) => line.text)),
        );
        const rawText = normalized(ocrLines.join(" "));
        const actual = {
          supplier: normalized(extraction.supplier?.value),
          reference: normalized(extraction.reference?.value),
          issueDate: extraction.issueDate?.value,
          totalMinor: extraction.total?.value.minor,
          taxTotalMinor: extraction.taxTotal?.value.minor,
        };
        const extractedValues = {
          supplier: extraction.supplier?.value,
          reference: extraction.reference?.value,
          issueDate: extraction.issueDate?.value,
          totalMinor: extraction.total?.value.minor,
          taxTotalMinor: extraction.taxTotal?.value.minor,
        };
        const fields = {};
        const fieldPresence = {};
        const fieldContainsExpected = {};
        const extractionMethods = {};
        const sourcePosition = {};
        for (const [key, expectedValue] of Object.entries(expected)) {
          fields[key] = actual[key] === expectedValue;
          fieldPresence[key] = extractedValues[key] !== undefined;
          if (["supplier", "reference"].includes(key)) {
            const extractedField = extraction[key];
            extractionMethods[key] = extractedField?.method ?? "missing";
            const matchingLines = ocrLines.flatMap((line, index) =>
              normalized(line).includes(expectedValue) ? [index] : [],
            );
            const selectedEvidence = extractedField?.evidence?.[0]?.text;
            const expectedLines = matchingLines.map((index) => ocrLines[index] ?? "");
            const supplierLabel =
              /\b(?:supplier|vendor|sold by|from|fornecedor|vendedor|emitido por|emitente|estabelecimento|comerciante|razao social|razão social|nome comercial)\b/i;
            const referenceLabel =
              /\b(?:invoice|fatura|factura|documento|reference|referencia|referência|n[.º°]?\s*(?:invoice|fatura|factura|doc))\b/i;
            sourcePosition[key] = {
              expectedInOcr: matchingLines.length > 0,
              expectedNearHeader: matchingLines.some((index) => index < 12),
              expectedAtPosition: matchingLines.map((index) =>
                index < 3 ? "first3" : index < 8 ? "4to8" : index < 16 ? "9to16" : "17plus",
              ),
              expectedLineHasLabel: expectedLines.some((line) =>
                (key === "supplier" ? supplierLabel : referenceLabel).test(line),
              ),
              expectedLineHasLegalSuffix: expectedLines.some((line) =>
                /\b(?:ltda|l\.?d\.?a\.?|s\.?a\.?|s\.?r\.?l\.?|unipessoal|lda)\b/i.test(line),
              ),
              selectedEvidenceContainsExpected:
                normalized(selectedEvidence).includes(expectedValue),
            };
          }
          if (["supplier", "reference"].includes(key))
            fieldContainsExpected[key] = normalized(extractedValues[key]).includes(expectedValue);
        }
        const rawOcrEvidence = {};
        for (const key of ["supplier", "reference"]) {
          if (expected[key] !== undefined) rawOcrEvidence[key] = rawText.includes(expected[key]);
        }
        if (expected.issueDate !== undefined) {
          const dateDigits = expected.issueDate.replace(/\D/gu, "");
          rawOcrEvidence.issueDate = ocrLines.some((line) =>
            line.replace(/\D/gu, "").includes(dateDigits),
          );
        }
        const ocrMoneyLines = ocrLines.map((line) =>
          [...line.matchAll(/\(?-?\d[\d.,'’]*(?:\s+\d{3})*(?:[.,]\d{1,4})?\)?/gu)]
            .map((match) => euroMinor(match[0]))
            .filter((value) => value !== undefined),
        );
        const ocrMoneyValues = ocrMoneyLines.flat();
        for (const key of ["totalMinor", "taxTotalMinor"])
          if (expected[key] !== undefined)
            rawOcrEvidence[key] = ocrMoneyValues.includes(expected[key]);
        for (const key of ["totalMinor", "taxTotalMinor"]) {
          const extractedField =
            key === "totalMinor"
              ? extraction.total
              : key === "taxTotalMinor"
                ? extraction.taxTotal
                : extraction[key];
          extractionMethods[key] = extractedField?.method ?? "missing";
          const expectedValue = expected[key];
          if (expectedValue !== undefined) {
            const evidenceText = extractedField?.evidence?.[0]?.text;
            const matchingLineIndexes = ocrMoneyLines.flatMap((values, index) =>
              values.includes(expectedValue) ? [index] : [],
            );
            const accountingLabel =
              key === "totalMinor"
                ? /\b(?:grand total|invoice total|total due|amount due|total|total a pagar|valor total|total da fatura|total da factura|montante total|importe total)\b/i
                : /\b(?:iva|imposto|tax|vat|gst|sales tax)\b/i;
            sourcePosition[key] = {
              expectedInOcr: rawOcrEvidence[key] ?? false,
              expectedOnLabeledLine: matchingLineIndexes.some((index) =>
                accountingLabel.test(ocrLines[index] ?? ""),
              ),
              expectedWithinTwoLinesOfLabel: matchingLineIndexes.some((index) =>
                ocrLines
                  .slice(Math.max(0, index - 2), Math.min(ocrLines.length, index + 3))
                  .some((line) => accountingLabel.test(line)),
              ),
              selectedEvidenceHasLabel: accountingLabel.test(evidenceText ?? ""),
              selectedEvidenceContainsExpected: extractedField?.value?.minor === expectedValue,
            };
          }
        }
        return {
          fields,
          fieldPresence,
          fieldContainsExpected,
          extractionMethods,
          sourcePosition,
          rawOcrEvidence,
          confidences: {
            supplier: extraction.supplier?.confidence ?? 0,
            reference: extraction.reference?.confidence ?? 0,
            issueDate: extraction.issueDate?.confidence ?? 0,
            totalMinor: extraction.total?.confidence ?? 0,
            taxTotalMinor: extraction.taxTotal?.confidence ?? 0,
          },
          ocrMs,
          extractionMs,
          elapsedMs: performance.now() - started,
        };
      },
      { encodedBytes, expected: item.expected },
    );
    observations.push(result);
    process.stderr.write(`Benchmarked ${index + 1}/${sample.length} documents locally.\n`);
  }
  if (remoteRequests.length)
    throw new Error("The local benchmark made an unexpected remote request.");
  const fieldStats = {};
  const fieldPresenceStats = {};
  const fieldContainsStats = {};
  const rawOcrStats = {};
  const extractionMethodStats = {};
  const sourcePositionStats = {};
  for (const observation of observations) {
    for (const [field, correct] of Object.entries(observation.fields)) {
      const stat = (fieldStats[field] ??= { correct: 0, count: 0 });
      stat.count++;
      stat.correct += Number(correct);
    }
    for (const [field, present] of Object.entries(observation.rawOcrEvidence)) {
      const stat = (rawOcrStats[field] ??= { present: 0, count: 0 });
      stat.count++;
      stat.present += Number(present);
    }
    for (const [field, present] of Object.entries(observation.fieldPresence)) {
      const stat = (fieldPresenceStats[field] ??= { extracted: 0, count: 0 });
      stat.count++;
      stat.extracted += Number(present);
    }
    for (const [field, contains] of Object.entries(observation.fieldContainsExpected)) {
      const stat = (fieldContainsStats[field] ??= { containsExpected: 0, count: 0 });
      stat.count++;
      stat.containsExpected += Number(contains);
    }
    for (const [field, method] of Object.entries(observation.extractionMethods)) {
      const stat = (extractionMethodStats[field] ??= {});
      stat[method] = (stat[method] ?? 0) + 1;
    }
    for (const [field, evidence] of Object.entries(observation.sourcePosition)) {
      const stat = (sourcePositionStats[field] ??= {
        expectedInOcr: 0,
        selectedEvidenceContainsExpected: 0,
        count: 0,
      });
      stat.count++;
      for (const key of ["expectedInOcr", "selectedEvidenceContainsExpected"])
        stat[key] += Number(evidence[key]);
      for (const key of [
        "expectedOnLabeledLine",
        "expectedWithinTwoLinesOfLabel",
        "selectedEvidenceHasLabel",
      ])
        if (evidence[key] !== undefined) stat[key] = (stat[key] ?? 0) + Number(evidence[key]);
      if (evidence.expectedNearHeader !== undefined)
        stat.expectedNearHeader =
          (stat.expectedNearHeader ?? 0) + Number(evidence.expectedNearHeader);
      if (evidence.expectedLineHasLabel !== undefined)
        stat.expectedLineHasLabel =
          (stat.expectedLineHasLabel ?? 0) + Number(evidence.expectedLineHasLabel);
      if (evidence.expectedLineHasLegalSuffix !== undefined)
        stat.expectedLineHasLegalSuffix =
          (stat.expectedLineHasLegalSuffix ?? 0) + Number(evidence.expectedLineHasLegalSuffix);
      for (const position of evidence.expectedAtPosition ?? [])
        (stat.positions ??= {})[position] = ((stat.positions ??= {})[position] ?? 0) + 1;
    }
  }
  for (const stat of Object.values(fieldStats)) stat.ci95 = wilson(stat.correct, stat.count);
  for (const stat of Object.values(rawOcrStats)) stat.ci95 = wilson(stat.present, stat.count);
  const ocrTimes = observations.map((observation) => observation.ocrMs);
  const fullTimes = observations.map((observation) => observation.elapsedMs);
  const output = {
    status: "passed",
    dataset: "Zenodo 6371710, CC BY 4.0; one Portuguese private-company invoice/receipt corpus",
    archiveChecksumsVerified: true,
    availableDocuments: cases.length,
    sampledDocuments: observations.length,
    sampleSelection: "systematic evenly spaced by filename over the sorted labelled corpus",
    language: "eng+por",
    fields: fieldStats,
    fieldPresence: fieldPresenceStats,
    fieldContainsExpected: fieldContainsStats,
    extractionMethods: extractionMethodStats,
    sourcePositionDiagnostics: sourcePositionStats,
    rawOcrEvidenceCoverage: rawOcrStats,
    latencyMs: { ocr: percentiles(ocrTimes), fullLocalCapture: percentiles(fullTimes) },
    remoteRequests: remoteRequests.length,
    privacy:
      "Only aggregate metrics were emitted; no document images or field values were logged or uploaded.",
  };
  console.log(JSON.stringify(output, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
