import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const runtime = resolve(root, "public", "idp-runtime");
const tesseract = resolve(runtime, "tesseract");
const core = resolve(tesseract, "core");
const tessdata = resolve(runtime, "tessdata");
const licenses = resolve(runtime, "licenses");

const assets = [
  ["node_modules/tesseract.js/dist/worker.min.js", resolve(tesseract, "worker.min.js")],
  [
    "node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
    resolve(core, "tesseract-core-simd-lstm.wasm.js"),
  ],
  [
    "node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm",
    resolve(core, "tesseract-core-simd-lstm.wasm"),
  ],
  [
    "node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js",
    resolve(core, "tesseract-core-lstm.wasm.js"),
  ],
  [
    "node_modules/tesseract.js-core/tesseract-core-lstm.wasm",
    resolve(core, "tesseract-core-lstm.wasm"),
  ],
  [
    "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
    resolve(tessdata, "eng.traineddata.gz"),
  ],
  ["node_modules/pdfjs-dist/LICENSE", resolve(licenses, "pdfjs-dist-LICENSE.txt")],
  ["node_modules/tesseract.js/LICENSE.md", resolve(licenses, "tesseract.js-LICENSE.md")],
  ["node_modules/tesseract.js-core/LICENSE", resolve(licenses, "tesseract.js-core-LICENSE.txt")],
  ["docs/documents-idp/THIRD-PARTY-NOTICES.md", resolve(runtime, "THIRD-PARTY-NOTICES.md")],
];

await Promise.all([
  mkdir(core, { recursive: true }),
  mkdir(tessdata, { recursive: true }),
  mkdir(licenses, { recursive: true }),
]);
for (const [source, destination] of assets) {
  await copyFile(resolve(root, source), destination);
}

console.info(`Prepared ${assets.length} local IDP OCR assets.`);
