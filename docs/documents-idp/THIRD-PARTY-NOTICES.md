# Local IDP runtime notices

The browser's optional local OCR/PDF feature packages the following third-party runtime assets.
Builds copy the upstream license texts into `public/idp-runtime/licenses/` and this notice into
`public/idp-runtime/THIRD-PARTY-NOTICES.md`.

| Asset                            | Pinned source                                    | License metadata / upstream                                                                         | Use                                               |
| -------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| PDF.js parser and renderer       | `pdfjs-dist@5.4.624`                             | Apache-2.0                                                                                          | Local PDF text parsing and scanned-page rendering |
| Tesseract.js browser worker      | `tesseract.js@6.0.1`                             | Apache-2.0                                                                                          | Browser worker API                                |
| Tesseract.js WASM core           | `tesseract.js-core@6.1.2` (resolved dependency)  | Apache-2.0                                                                                          | Local OCR runtime                                 |
| English integerized trained data | `@tesseract.js-data/eng@1.0.0`, `4.0.0_best_int` | Package metadata: MIT; upstream [`naptha/tessdata`](https://github.com/naptha/tessdata): Apache-2.0 | English OCR model                                 |
| PaddleOCR browser SDK            | `@paddleocr/paddleocr-js@0.4.2`                  | Apache-2.0; [PaddleOCR source](https://github.com/PaddlePaddle/PaddleOCR)                           | Optional local second OCR engine                  |
| PP-OCRv5 mobile detector         | Official PaddleX 3.0.0 ONNX archive              | Apache-2.0; [model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx)              | Local text detection                              |
| PP-OCRv5 mobile recognizer       | Official PaddleX 3.0.0 ONNX archive              | Apache-2.0; [model card](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx)              | Local text recognition                            |
| ONNX Runtime Web                 | `onnxruntime-web@1.24.3` (locked override)       | MIT; see `licenses/onnxruntime-LICENSE-MIT.txt`                                                     | Local ONNX inference                              |
| OpenCV.js                        | `@techstark/opencv-js` (lockfile)                | Apache-2.0; see shipped package files                                                               | Image preprocessing and OCR geometry              |

The trained data and pinned model archives are served from the application origin. OCR workers,
model archives, and ONNX Runtime WASM use explicit same-origin paths; no OCR or model CDN fallback
is configured. PaddleOCR model archives are fetched from the official PaddlePaddle model host during
a clean build and SHA-256 checked before being copied into the output.
No user document bytes are submitted to an OCR provider by the local path. This notice is not a
substitute for a release-level transitive SBOM and legal review.
