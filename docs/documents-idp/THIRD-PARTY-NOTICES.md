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

The trained data is shipped with the application and served from its own origin. The OCR worker is
configured with explicit same-origin worker, core and language-data paths; there is no CDN fallback.
No user document bytes are submitted to an OCR provider by the local path. This notice is not a
substitute for a release-level transitive SBOM and legal review.
