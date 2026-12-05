import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { resolve } from "node:path";

const root = process.cwd();
const runtime = resolve(root, "public", "idp-runtime");
const tesseract = resolve(runtime, "tesseract");
const core = resolve(tesseract, "core");
const tessdata = resolve(runtime, "tessdata");
const licenses = resolve(runtime, "licenses");
const paddle = resolve(runtime, "paddle");
const onnxruntime = resolve(runtime, "onnxruntime");
const onnxRuntimePackage = resolve(
  root,
  "node_modules/@paddleocr/paddleocr-js/node_modules/onnxruntime-web",
);

const paddleModels = [
  {
    file: "PP-OCRv5_mobile_det.tar",
    url: "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv5_mobile_det_onnx_infer.tar",
    sha256: "781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30",
  },
  {
    file: "PP-OCRv5_mobile_rec.tar",
    url: "https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv5_mobile_rec_onnx_infer.tar",
    sha256: "f7e792bc836f36e7ef895ad47c426d75b0b75b1650caa6d63fe9418441ffba8c",
  },
];

const tesseractModel = {
  file: "eng.traineddata.gz",
  url: "https://raw.githubusercontent.com/naptha/tessdata/806cd9adc8c6e8abc11c782db1818c990576bebc/4.0.0_best_int/eng.traineddata.gz",
  sha256: "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91",
};

const tesseractLanguageModels = [
  {
    code: "deu",
    url: "https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/deu.traineddata",
    sha256: "8407331d6aa0229dc927685c01a7938fc5a641d1a9524f74838cdac599f0d06e",
  },
  {
    code: "fra",
    url: "https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/fra.traineddata",
    sha256: "907743d98915c91a3906dfbf6e48b97598346698fe53aaa797e1a064ffcac913",
  },
  {
    code: "spa",
    url: "https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/spa.traineddata",
    sha256: "e2c1ffdad8b30f26c45d4017a9183d3a7f9aa69e59918be4f88b126fac99ab2c",
  },
  {
    code: "por",
    url: "https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/por.traineddata",
    sha256: "711de9dbb8052067bd42f16b9119967f30bada80d57e2ef24f65d09f531adb04",
  },
  {
    code: "ita",
    url: "https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/ita.traineddata",
    sha256: "8df9c89176fb93f56bf4b2d4ede04c01c1f31d4b7697fbd76cc336df700f3f38",
  },
  {
    code: "nld",
    url: "https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/4.1.0/nld.traineddata",
    sha256: "92e7a1ad4bf8082e268de57c7823316ec024935702c6ed2a1e473b3a071aa733",
  },
];

async function ensurePinnedAsset(asset, directory, label) {
  const destination = resolve(directory, asset.file);
  let bytes;
  try {
    bytes = await readFile(destination);
  } catch {
    const response = await fetch(asset.url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`${label} download failed (${response.status}).`);
    bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(`${destination}.partial`, bytes);
    await rename(`${destination}.partial`, destination);
  }
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== asset.sha256) throw new Error(`${label} integrity check failed: ${asset.file}`);
}

async function ensureCompressedLanguageModel(asset) {
  const destination = resolve(tessdata, `${asset.code}.traineddata.gz`);
  try {
    const cached = await readFile(destination);
    const uncompressed = gunzipSync(cached);
    const actual = createHash("sha256").update(uncompressed).digest("hex");
    if (actual !== asset.sha256)
      throw new Error(`Tesseract ${asset.code} model integrity check failed.`);
    return;
  } catch (error) {
    if (error instanceof Error && !("code" in error && error.code === "ENOENT")) throw error;
  }
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok)
    throw new Error(`Tesseract ${asset.code} model download failed (${response.status}).`);
  const source = Buffer.from(await response.arrayBuffer());
  const actual = createHash("sha256").update(source).digest("hex");
  if (actual !== asset.sha256)
    throw new Error(`Tesseract ${asset.code} model integrity check failed.`);
  const compressed = gzipSync(source, { mtime: 0 });
  await writeFile(`${destination}.partial`, compressed);
  await rename(`${destination}.partial`, destination);
}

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
    resolve(onnxRuntimePackage, "dist/ort-wasm-simd-threaded.wasm"),
    resolve(onnxruntime, "ort-wasm-simd-threaded.wasm"),
  ],
  [
    resolve(onnxRuntimePackage, "dist/ort-wasm-simd-threaded.mjs"),
    resolve(onnxruntime, "ort-wasm-simd-threaded.mjs"),
  ],
  ["node_modules/pdfjs-dist/LICENSE", resolve(licenses, "pdfjs-dist-LICENSE.txt")],
  [
    "docs/documents-idp/licenses/PADDLEOCR-APACHE-2.0.txt",
    resolve(licenses, "paddleocr-LICENSE-APACHE-2.0.txt"),
  ],
  [
    "docs/documents-idp/licenses/TESSDATA-APACHE-2.0.txt",
    resolve(licenses, "tessdata-LICENSE-APACHE-2.0.txt"),
  ],
  ["node_modules/tesseract.js/LICENSE.md", resolve(licenses, "tesseract.js-LICENSE.md")],
  ["node_modules/tesseract.js-core/LICENSE", resolve(licenses, "tesseract.js-core-LICENSE.txt")],
  ["node_modules/@techstark/opencv-js/LICENSE", resolve(licenses, "opencv-js-LICENSE.txt")],
  [
    "docs/documents-idp/licenses/ONNXRUNTIME-MIT.txt",
    resolve(licenses, "onnxruntime-LICENSE-MIT.txt"),
  ],
  ["docs/documents-idp/THIRD-PARTY-NOTICES.md", resolve(runtime, "THIRD-PARTY-NOTICES.md")],
];

await Promise.all([
  mkdir(core, { recursive: true }),
  mkdir(tessdata, { recursive: true }),
  mkdir(licenses, { recursive: true }),
  mkdir(paddle, { recursive: true }),
  mkdir(onnxruntime, { recursive: true }),
]);
for (const model of paddleModels) await ensurePinnedAsset(model, paddle, "PaddleOCR model");
await ensurePinnedAsset(tesseractModel, tessdata, "Tesseract model");
for (const model of tesseractLanguageModels) await ensureCompressedLanguageModel(model);
for (const [source, destination] of assets) {
  await copyFile(resolve(root, source), destination);
}

console.info(
  `Prepared ${assets.length + paddleModels.length + tesseractLanguageModels.length} local IDP OCR assets.`,
);
