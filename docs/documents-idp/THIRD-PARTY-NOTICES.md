# Local IDP runtime notices

The browser's optional local OCR/PDF feature packages the following third-party runtime assets.
Builds copy the upstream license texts into `public/idp-runtime/licenses/` and this notice into
`public/idp-runtime/THIRD-PARTY-NOTICES.md`.

| Asset                            | Pinned source                                                                                            | License metadata / upstream                                                                                           | Use                                               |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| PDF.js parser and renderer       | `pdfjs-dist@5.4.624`                                                                                     | Apache-2.0                                                                                                            | Local PDF text parsing and scanned-page rendering |
| Tesseract.js browser worker      | `tesseract.js@6.0.1`                                                                                     | Apache-2.0                                                                                                            | Browser worker API                                |
| Tesseract.js WASM core           | `tesseract.js-core@6.1.2` (resolved dependency)                                                          | Apache-2.0                                                                                                            | Local OCR runtime                                 |
| English integerized trained data | `naptha/tessdata` commit `806cd9adc8c6e8abc11c782db1818c990576bebc`, `4.0.0_best_int/eng.traineddata.gz` | Apache-2.0; see `licenses/TESSDATA-APACHE-2.0.txt`                                                                    | English OCR model                                 |
| German, French, Spanish, Portuguese, Italian and Dutch trained data | `tesseract-ocr/tessdata_best` release tag `4.1.0`; source hashes are pinned in `scripts/copy-idp-runtime-assets.mjs` | Apache-2.0; see `licenses/TESSDATA-APACHE-2.0.txt` and [upstream license](https://github.com/tesseract-ocr/tessdata_best/blob/4.1.0/LICENSE) | Optional local OCR language models |
| PaddleOCR browser SDK            | `@paddleocr/paddleocr-js@0.4.2`                                                                          | Apache-2.0; see `licenses/PADDLEOCR-APACHE-2.0.txt` and [PaddleOCR source](https://github.com/PaddlePaddle/PaddleOCR) | Optional local second OCR engine                  |
| PP-OCRv5 mobile detector         | Official PaddleX 3.0.0 ONNX archive                                                                      | Apache-2.0; [model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx)                                | Local text detection                              |
| PP-OCRv5 mobile recognizer       | Official PaddleX 3.0.0 ONNX archive                                                                      | Apache-2.0; [model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx)                                | Local text recognition                            |
| ONNX Runtime Web                 | `onnxruntime-web@1.24.3` (locked override)                                                               | MIT; see `licenses/onnxruntime-LICENSE-MIT.txt`                                                                       | Local ONNX inference                              |
| OpenCV.js                        | `@techstark/opencv-js` (lockfile)                                                                        | Apache-2.0; see shipped package files                                                                                 | Image preprocessing and OCR geometry              |

The trained data and pinned model archives are served from the application origin. OCR workers,
model archives, and ONNX Runtime WASM use explicit same-origin paths; no OCR or model CDN fallback
is configured. The Tesseract data is fetched from its pinned upstream commit; Tesseract and PaddleOCR
model archives are SHA-256 checked before being copied into the output.
No user document bytes are submitted to an OCR provider by the local path. This notice is not a
substitute for a release-level transitive SBOM and legal review.
